import type { DeliveryMode } from "./courseClassConfig";

export const deliveryModeTones: Record<DeliveryMode, string> = {
  onsite: "bg-slate-100 text-slate-700",
  hybrid: "bg-sky-50 text-sky-800",
  online: "bg-emerald-50 text-emerald-700",
};
