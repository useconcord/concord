//! Register proof.
//!
//! A fund's official register says who owns what. The same shares also exist as a Stellar asset.
//! This contract takes the register's lines, reads every one of those balances itself, and records
//! the audit pack they came from only if all of them match. A wrong line means no record: the
//! network refuses the transaction.
//!
//! The contract has no owner, no upgrade path and holds no funds. It proves one thing: at the
//! recorded ledger, each submitted line equalled the live balance. It cannot see a holder that the
//! register leaves out; Concord's own reconciliation covers that direction.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::StellarAssetClient,
    xdr::ToXdr, Address, BytesN, Env, Error as HostError, Map, Vec,
};

/// The Stellar Asset Contract's code for "this account has no trustline for the asset".
const TRUSTLINE_MISSING: u32 = 13;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// At least one line differs from the live balance. Call `check` to see which.
    RegisterMismatch = 1,
    /// No lines were submitted, so there is nothing to prove.
    EmptyRegister = 2,
    /// A line has negative units.
    NegativeUnits = 3,
    /// The register's total does not fit in an i128.
    TotalOverflow = 4,
    /// The asset refused to report a balance, so the line can be neither confirmed nor denied.
    BalanceUnreadable = 5,
    /// No proof is recorded under that number or digest.
    NotFound = 6,
}

/// A register line that disagrees with the chain. Units are in the asset's smallest unit.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Break {
    pub account: Address,
    pub register_units: i128,
    pub chain_units: i128,
}

/// A recorded match between a register and the chain.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proof {
    /// 1 for the asset's first proof, then 2, 3...
    pub seq: u32,
    pub asset: Address,
    /// The asset admin that signed for this proof.
    pub publisher: Address,
    /// The audit pack's SHA-256 content digest.
    pub pack: BytesN<32>,
    /// SHA-256 of the submitted lines' XDR, so a pack can be tied to the lines that were checked.
    pub lines_hash: BytesN<32>,
    pub holders: u32,
    pub units: i128,
    pub ledger: u32,
    pub closed_at: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Count(Address),
    Proof(Address, u32),
    /// Latest proof number for a pack digest.
    Pack(Address, BytesN<32>),
}

#[contractevent]
pub struct Published {
    #[topic]
    pub asset: Address,
    #[topic]
    pub pack: BytesN<32>,
    pub seq: u32,
    pub lines_hash: BytesN<32>,
    pub holders: u32,
    pub units: i128,
}

#[contract]
pub struct RegisterProof;

#[contractimpl]
impl RegisterProof {
    /// Compare register lines with live balances and return the ones that differ. Read-only, and
    /// open to anyone: simulate it for free.
    pub fn check(env: Env, asset: Address, lines: Map<Address, i128>) -> Result<Vec<Break>, Error> {
        compare(&env, &asset, &lines).map(|(breaks, _)| breaks)
    }

    /// Record `pack` against `asset`, only if every line matches the live balance right now. The
    /// asset's own admin must sign, so nobody else can publish on a fund's behalf.
    pub fn publish(
        env: Env,
        asset: Address,
        pack: BytesN<32>,
        lines: Map<Address, i128>,
    ) -> Result<Proof, Error> {
        let publisher = StellarAssetClient::new(&env, &asset).admin();
        publisher.require_auth();

        let (breaks, units) = compare(&env, &asset, &lines)?;
        if !breaks.is_empty() {
            return Err(Error::RegisterMismatch);
        }

        let count_key = DataKey::Count(asset.clone());
        let seq = Self::count(env.clone(), asset.clone()) + 1;
        let proof = Proof {
            seq,
            asset: asset.clone(),
            publisher,
            pack: pack.clone(),
            lines_hash: env.crypto().sha256(&lines.clone().to_xdr(&env)).to_bytes(),
            holders: lines.len(),
            units,
            ledger: env.ledger().sequence(),
            closed_at: env.ledger().timestamp(),
        };
        save(&env, &count_key, &seq);
        save(&env, &DataKey::Proof(asset.clone(), seq), &proof);
        save(&env, &DataKey::Pack(asset.clone(), pack.clone()), &seq);
        let ttl = env.storage().max_ttl();
        env.storage().instance().extend_ttl(ttl, ttl);

        Published {
            asset,
            pack,
            seq,
            lines_hash: proof.lines_hash.clone(),
            holders: proof.holders,
            units,
        }
        .publish(&env);
        Ok(proof)
    }

    /// How many proofs the asset has.
    pub fn count(env: Env, asset: Address) -> u32 {
        env.storage()
            .persistent()
            .get(&DataKey::Count(asset))
            .unwrap_or(0)
    }

    /// The asset's proof number `seq`.
    pub fn get(env: Env, asset: Address, seq: u32) -> Result<Proof, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Proof(asset, seq))
            .ok_or(Error::NotFound)
    }

    /// The most recent proof for an audit pack, looked up by the pack's digest.
    pub fn by_pack(env: Env, asset: Address, pack: BytesN<32>) -> Result<Proof, Error> {
        let seq = env
            .storage()
            .persistent()
            .get(&DataKey::Pack(asset.clone(), pack))
            .ok_or(Error::NotFound)?;
        Self::get(env, asset, seq)
    }
}

/// Read every line's balance from the asset. Returns the lines that differ and the register total.
fn compare(
    env: &Env,
    asset: &Address,
    lines: &Map<Address, i128>,
) -> Result<(Vec<Break>, i128), Error> {
    if lines.is_empty() {
        return Err(Error::EmptyRegister);
    }
    let token = StellarAssetClient::new(env, asset);
    let mut breaks = Vec::new(env);
    let mut total: i128 = 0;
    for (account, register_units) in lines.iter() {
        if register_units < 0 {
            return Err(Error::NegativeUnits);
        }
        total = total
            .checked_add(register_units)
            .ok_or(Error::TotalOverflow)?;
        let chain_units = match token.try_balance(&account) {
            Ok(Ok(units)) => units,
            // No trustline means the account holds none of the asset.
            Err(Ok(e)) if e == HostError::from_contract_error(TRUSTLINE_MISSING) => 0,
            _ => return Err(Error::BalanceUnreadable),
        };
        if chain_units != register_units {
            breaks.push_back(Break {
                account,
                register_units,
                chain_units,
            });
        }
    }
    Ok((breaks, total))
}

/// Write a persistent entry and keep it live for as long as the network allows.
fn save<V>(env: &Env, key: &DataKey, value: &V)
where
    V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>,
{
    let storage = env.storage().persistent();
    storage.set(key, value);
    let ttl = env.storage().max_ttl();
    storage.extend_ttl(key, ttl, ttl);
}

#[cfg(test)]
mod test;
