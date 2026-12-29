"use client";

import { AdminGate } from "@/components/admin/AdminGate";
import { AdminPage } from "@/components/admin/AdminPage";

export default function AdminRoute() {
  return (
    <AdminGate>
      <AdminPage />
    </AdminGate>
  );
}
