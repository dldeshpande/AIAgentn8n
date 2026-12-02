"use client";

import { api } from "@/lib/client";

export function LogoutButton() {
  return (
    <button
      className="link"
      onClick={async () => {
        await api("/api/auth/logout", { method: "POST", body: {} });
        window.location.href = "/login";
      }}
    >
      Sign out
    </button>
  );
}
