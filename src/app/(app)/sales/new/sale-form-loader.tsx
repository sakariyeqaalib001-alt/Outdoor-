"use client";

import dynamic from "next/dynamic";
import { FormSkeleton } from "@/components/page-skeleton";

/** The form reads its draft from this device's storage, so it renders only in the browser. */
export const SaleFormLoader = dynamic(() => import("./sale-form").then((m) => m.SaleForm), {
  ssr: false,
  loading: () => <FormSkeleton />,
});
