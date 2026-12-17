"use client";

import Link from "next/link";
import { motion } from "motion/react";
import {
  ArrowUpRight,
  CheckCircle2,
  Table2,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { useAdminContext } from "@/components/admin/admin-shell";
import { EASE_OUT_EXPO } from "@/lib/motion";

export function AdminOverview() {
  const { data } = useAdminContext();
  const { overview } = data;

  const metrics = [
    {
      label: "Total Tables",
      value: overview.totalTables,
      hint: `${overview.inactiveTables} inactive`,
      icon: Table2,
      tone: "text-primary bg-primary/12",
    },
    {
      label: "Occupied Tables",
      value: overview.occupiedTables,
      hint:
        overview.occupiedTables === 0
          ? "No tables currently occupied"
          : "Currently serving guests",
      icon: Table2,
      tone: "text-red-500 bg-red-500/12",
    },
    {
      label: "Available Tables",
      value: overview.availableTables,
      hint:
        overview.availableTables === 0
          ? "No tables configured yet"
          : "Ready for seating",
      icon: CheckCircle2,
      tone: "text-emerald-500 bg-emerald-500/12",
    },
    {
      label: "Total Menu Items",
      value: overview.totalMenuItems,
      hint: `${overview.availableMenuItems} available`,
      icon: UtensilsCrossed,
      tone: "text-secondary bg-secondary/15",
    },
    {
      label: "Active Staff",
      value: overview.activeStaffMembers,
      hint: `${overview.totalStaffAccounts} total accounts`,
      icon: Users,
      tone: "text-primary bg-primary/12",
    },
  ];

  const quickActions = [
    {
      href: "/admin/tables",
      title: "Table Management",
      description:
        "Add floor tables, adjust capacities, or activate and deactivate tables safely.",
    },
    {
      href: "/admin/menu",
      title: "Menu Management",
      description:
        "Organize categories, update INR dish pricing, and toggle real-time availability.",
    },
    {
      href: "/admin/staff",
      title: "Staff Management",
      description:
        "Provision Staff IDs, manage role access, and review individual staff profiles.",
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {metrics.map((metric, idx) => {
          const Icon = metric.icon;
          return (
            <motion.div
              key={metric.label}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: 0.3,
                delay: idx * 0.04,
                ease: EASE_OUT_EXPO,
              }}
              className="rounded-2xl border border-border bg-card p-5 shadow-xs"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted">
                  {metric.label}
                </span>
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-xl ${metric.tone}`}
                >
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 font-heading text-3xl font-bold tabular-nums text-ink">
                {metric.value}
              </p>
              <p className="mt-1 text-xs text-muted">{metric.hint}</p>
            </motion.div>
          );
        })}
      </section>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {quickActions.map((action) => (
          <Link
            key={action.href}
            href={action.href}
            className="group rounded-2xl border border-border bg-card p-5 transition hover:border-primary/45 hover:shadow-md"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-heading text-base font-bold text-ink">
                {action.title}
              </h2>
              <ArrowUpRight className="h-4 w-4 text-muted transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary" />
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              {action.description}
            </p>
          </Link>
        ))}
      </section>
    </div>
  );
}
