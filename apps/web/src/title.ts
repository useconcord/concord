import { useEffect } from "react";
import type { AssetSummary } from "./api";
import { TABS, type Route } from "./route";

export const APP_TITLE = "Concord";

export interface DocumentTitleParts {
  page?: string;
  assetCode?: string;
  openBreaks?: number;
}

/**
 * Builds a WCAG 2.4.2 descriptive page title, e.g. "(3) Reconciliation - BENJI - Concord".
 */
export function buildDocumentTitle({ page, assetCode, openBreaks = 0 }: DocumentTitleParts = {}): string {
  const parts = [page, assetCode, APP_TITLE].filter((part): part is string => Boolean(part && part.trim()));
  const base = parts.join(" - ");
  return openBreaks > 0 ? `(${openBreaks}) ${base}` : base;
}

function assetOpenBreaks(asset: AssetSummary): number {
  return asset.openBreaks.reconciliation + asset.openBreaks.controls + asset.openBreaks.actions;
}

export function routeDocumentTitle(route: Route, asset?: AssetSummary, shownAssets: AssetSummary[] = []): string {
  if (route.page === "settings") return buildDocumentTitle({ page: "Settings" });
  if (route.page === "asset") {
    const tabLabel = TABS.find(([key]) => key === route.tab)?.[1] ?? "Reconciliation";
    return buildDocumentTitle({
      page: tabLabel,
      ...(asset ? { assetCode: asset.code, openBreaks: assetOpenBreaks(asset) } : {}),
    });
  }
  if (route.page === "home") {
    const openBreaks = shownAssets.reduce((sum, item) => sum + assetOpenBreaks(item), 0);
    return buildDocumentTitle({ page: "All assets", openBreaks });
  }
  return APP_TITLE;
}

/**
 * Keeps `document.title` aligned with the active view and restores `"Concord"` on unmount (e.g. sign-out).
 */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title;
    return () => {
      document.title = APP_TITLE;
    };
  }, [title]);
}
