use super::*;
use soroban_sdk::{
    contract, contractimpl, map, symbol_short,
    testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke},
    vec, Event as _, IntoVal,
};

/// A real account address with no trustline for any test asset.
const STRANGER: &str = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

struct Fund {
    env: Env,
    proof: RegisterProofClient<'static>,
    asset: Address,
    admin: Address,
    a: Address,
    b: Address,
}

/// An asset with two holders: `a` has 1,000 units and `b` has 250.
fn fund() -> Fund {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_sequence_number(42);
    env.ledger().set_timestamp(1_798_000_000);
    let proof = RegisterProofClient::new(&env, &env.register(RegisterProof, ()));
    let admin = Address::generate(&env);
    let asset = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let (a, b) = (Address::generate(&env), Address::generate(&env));
    let token = StellarAssetClient::new(&env, &asset);
    token.mint(&a, &1_000);
    token.mint(&b, &250);
    Fund {
        env,
        proof,
        asset,
        admin,
        a,
        b,
    }
}

fn digest(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

#[test]
fn records_a_register_that_matches() {
    let f = fund();
    let pack = digest(&f.env, 7);
    let lines = map![&f.env, (f.a.clone(), 1_000), (f.b.clone(), 250)];
    assert_eq!(f.proof.check(&f.asset, &lines), vec![&f.env]);

    let proof = f.proof.publish(&f.asset, &pack, &lines);
    let lines_hash = f.env.crypto().sha256(&lines.to_xdr(&f.env)).to_bytes();
    assert_eq!(
        f.env.events().all().filter_by_contract(&f.proof.address),
        [Published {
            asset: f.asset.clone(),
            pack: pack.clone(),
            seq: 1,
            lines_hash: lines_hash.clone(),
            holders: 2,
            units: 1_250,
        }
        .to_xdr(&f.env, &f.proof.address)]
    );
    assert_eq!(
        proof,
        Proof {
            seq: 1,
            asset: f.asset.clone(),
            publisher: f.admin.clone(),
            pack: pack.clone(),
            lines_hash,
            holders: 2,
            units: 1_250,
            ledger: 42,
            closed_at: 1_798_000_000,
        }
    );
    assert_eq!(f.proof.get(&f.asset, &1), proof);
    assert_eq!(f.proof.by_pack(&f.asset, &pack), proof);
}

#[test]
fn refuses_one_wrong_line_and_names_it() {
    let f = fund();
    let pack = digest(&f.env, 7);
    let lines = map![&f.env, (f.a.clone(), 1_001), (f.b.clone(), 250)];
    assert_eq!(
        f.proof.try_publish(&f.asset, &pack, &lines),
        Err(Ok(Error::RegisterMismatch))
    );
    assert_eq!(f.proof.count(&f.asset), 0);
    assert_eq!(
        f.proof.try_by_pack(&f.asset, &pack),
        Err(Ok(Error::NotFound))
    );
    assert_eq!(
        f.proof.check(&f.asset, &lines),
        vec![
            &f.env,
            Break {
                account: f.a.clone(),
                register_units: 1_001,
                chain_units: 1_000
            }
        ]
    );
}

#[test]
fn refuses_after_the_chain_moves() {
    let f = fund();
    let lines = map![&f.env, (f.a.clone(), 1_000), (f.b.clone(), 250)];
    f.proof.publish(&f.asset, &digest(&f.env, 1), &lines);
    StellarAssetClient::new(&f.env, &f.asset).transfer(&f.a, &f.b, &1);
    assert_eq!(
        f.proof.try_publish(&f.asset, &digest(&f.env, 2), &lines),
        Err(Ok(Error::RegisterMismatch))
    );
    assert_eq!(f.proof.count(&f.asset), 1);
}

#[test]
fn an_account_without_a_trustline_holds_nothing() {
    let f = fund();
    let stranger = Address::from_str(&f.env, STRANGER);
    let none = map![&f.env, (f.a.clone(), 1_000), (stranger.clone(), 0)];
    assert_eq!(f.proof.check(&f.asset, &none), vec![&f.env]);
    let some = map![&f.env, (f.a.clone(), 1_000), (stranger.clone(), 5)];
    assert_eq!(
        f.proof.check(&f.asset, &some),
        vec![
            &f.env,
            Break {
                account: stranger,
                register_units: 5,
                chain_units: 0
            }
        ]
    );
}

#[test]
fn only_the_asset_admin_can_publish() {
    let f = fund();
    let pack = digest(&f.env, 7);
    let lines = map![&f.env, (f.a.clone(), 1_000)];
    let args = (f.asset.clone(), pack.clone(), lines.clone()).into_val(&f.env);
    let invoke = MockAuthInvoke {
        contract: &f.proof.address,
        fn_name: "publish",
        args,
        sub_invokes: &[],
    };
    let by = |address| {
        [MockAuth {
            address,
            invoke: &invoke,
        }]
    };
    assert!(f
        .proof
        .mock_auths(&by(&f.a))
        .try_publish(&f.asset, &pack, &lines)
        .is_err());
    assert_eq!(f.proof.count(&f.asset), 0);
    f.proof
        .mock_auths(&by(&f.admin))
        .publish(&f.asset, &pack, &lines);
    assert_eq!(f.proof.count(&f.asset), 1);
}

#[test]
fn numbers_proofs_per_asset_and_finds_the_latest_for_a_pack() {
    let f = fund();
    let lines = map![&f.env, (f.a.clone(), 1_000)];
    let (one, two) = (digest(&f.env, 1), digest(&f.env, 2));
    f.proof.publish(&f.asset, &one, &lines);
    f.proof.publish(&f.asset, &two, &lines);
    f.proof.publish(&f.asset, &one, &lines);
    assert_eq!(f.proof.count(&f.asset), 3);
    assert_eq!(f.proof.by_pack(&f.asset, &one).seq, 3);
    assert_eq!(f.proof.by_pack(&f.asset, &two).seq, 2);
    assert_eq!(f.proof.get(&f.asset, &1).pack, one);

    let other = f
        .env
        .register_stellar_asset_contract_v2(f.admin.clone())
        .address();
    assert_eq!(f.proof.count(&other), 0);
    assert_eq!(f.proof.try_by_pack(&other, &one), Err(Ok(Error::NotFound)));
}

#[test]
fn refuses_empty_negative_and_overflowing_registers() {
    let f = fund();
    let pack = digest(&f.env, 7);
    let refused = |lines| f.proof.try_publish(&f.asset, &pack, &lines);
    assert_eq!(refused(Map::new(&f.env)), Err(Ok(Error::EmptyRegister)));
    assert_eq!(
        refused(map![&f.env, (f.a.clone(), -1)]),
        Err(Ok(Error::NegativeUnits))
    );
    assert_eq!(
        refused(map![
            &f.env,
            (f.a.clone(), i128::MAX),
            (f.b.clone(), i128::MAX)
        ]),
        Err(Ok(Error::TotalOverflow))
    );
}

/// An asset that will not report balances, for a reason other than a missing trustline.
#[contract]
struct Broken;

#[contractimpl]
impl Broken {
    pub fn admin(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&symbol_short!("admin"))
            .unwrap()
    }
    pub fn balance(_env: Env, _id: Address) -> Result<i128, Error> {
        Err(Error::NotFound)
    }
}

#[test]
fn an_unreadable_balance_is_not_treated_as_zero() {
    let f = fund();
    let broken = f.env.register(Broken, ());
    f.env.as_contract(&broken, || {
        f.env
            .storage()
            .instance()
            .set(&symbol_short!("admin"), &f.admin)
    });
    assert_eq!(
        f.proof
            .try_publish(&broken, &digest(&f.env, 7), &map![&f.env, (f.a.clone(), 0)]),
        Err(Ok(Error::BalanceUnreadable))
    );
}
