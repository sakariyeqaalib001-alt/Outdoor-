"use client";

import dynamic from "next/dynamic";
import { FormSkeleton } from "@/components/page-skeleton";

/** The form keeps a new lead's draft in this device's storage, so it renders only in the browser. */
export const LeadFormLoader = dynamic(() => import("./lead-form").then((m) => m.LeadForm), {
  ssr: false,
  loading: () => <FormSkeleton />,
});
