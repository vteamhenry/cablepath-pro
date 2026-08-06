import React from "react";

export const STATUS_COLORS = {
  waiting_for_port: "text-orange-400 bg-orange-500/10 border-orange-500/20",
  new: "text-sky-400 bg-sky-500/10 border-sky-500/20",
  designed: "text-violet-400 bg-violet-500/10 border-violet-500/20",
  approved: "text-amber-400 bg-amber-500/10 border-amber-500/20",
  in_progress: "text-blue-400 bg-blue-500/10 border-blue-500/20",
  completed: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
  cancelled: "text-zinc-400 bg-zinc-500/10 border-zinc-500/20",
  investigating: "text-fuchsia-400 bg-fuchsia-500/10 border-fuchsia-500/20",
  assigned: "text-amber-400 bg-amber-500/10 border-amber-500/20",
  on_hold: "text-zinc-400 bg-zinc-500/10 border-zinc-500/20",
  available: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
  reserved: "text-amber-400 bg-amber-500/10 border-amber-500/20",
  used: "text-blue-400 bg-blue-500/10 border-blue-500/20",
  faulty: "text-red-400 bg-red-500/10 border-red-500/20",
  planned: "text-violet-400 bg-violet-500/10 border-violet-500/20",
  installed: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
  verified: "text-sky-400 bg-sky-500/10 border-sky-500/20",
};

export const STATUS_LABELS = {
  waiting_for_port: "Waiting for Port",
  new: "New",
  designed: "Designed",
  approved: "Approved",
  in_progress: "In Progress",
  completed: "Completed",
  cancelled: "Cancelled",
  investigating: "Investigation",
  assigned: "Assigned",
  on_hold: "On Hold",
  available: "Available",
  reserved: "Reserved",
  used: "Used",
  faulty: "Faulty",
  planned: "Planned",
  installed: "Installed",
  verified: "Verified",
};

export const PRIORITY_COLORS = {
  low: "text-zinc-400 bg-zinc-500/10",
  medium: "text-sky-400 bg-sky-500/10",
  high: "text-amber-400 bg-amber-500/10",
  critical: "text-red-400 bg-red-500/10",
};

export const ENV_COLORS = {
  PRD: "text-emerald-400 bg-emerald-500/10 border-emerald-500/30",
  UAT: "text-amber-400 bg-amber-500/10 border-amber-500/30",
  DR: "text-red-400 bg-red-500/10 border-red-500/30",
};

export const CABLE_TYPE_COLORS = {
  mm_fiber: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
  sm_fiber: "text-violet-400 bg-violet-500/10 border-violet-500/20",
  c6a_copper: "text-amber-400 bg-amber-500/10 border-amber-500/20",
};

export const CABLE_TYPE_LABELS = {
  mm_fiber: "MM Fiber",
  sm_fiber: "SM Fiber",
  c6a_copper: "C6A Copper",
};

export function StatusBadge({ status }) {
  const cls = STATUS_COLORS[status] || "text-zinc-400 bg-zinc-500/10";
  const label = STATUS_LABELS[status] || status?.replace("_", " ");
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] mono uppercase tracking-wider border ${cls}`}>
      {label}
    </span>
  );
}

export function EnvBadge({ environment }) {
  if (!environment) return null;
  const cls = ENV_COLORS[environment] || "text-zinc-400 bg-zinc-500/10 border-zinc-500/20";
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] mono uppercase tracking-wider border ${cls}`}>
      {environment}
    </span>
  );
}

export function CableTypeBadge({ type }) {
  if (!type) return null;
  const cls = CABLE_TYPE_COLORS[type] || "text-zinc-400 bg-zinc-500/10 border-zinc-500/20";
  const label = CABLE_TYPE_LABELS[type] || type;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] mono uppercase tracking-wider border ${cls}`}>
      {label}
    </span>
  );
}