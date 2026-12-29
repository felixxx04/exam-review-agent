"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldAlert } from "lucide-react";
import { api, AUTH_REQUIRED_EVENT, type AuthUser } from "@/lib/api";

export function AdminGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [state, setState] = useState<
    "loading" | "allowed" | "forbidden" | "error"
  >("loading");

  useEffect(() => {
    let active = true;
    const onAuthRequired = () => router.replace("/login");
    window.addEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    api.auth
      .me()
      .then((user: AuthUser) => {
        if (!active) return;
        if (user.role === "admin" && !user.is_disabled) setState("allowed");
        else {
          setState("forbidden");
          router.replace("/");
        }
      })
      .catch(() => {
        if (active) {
          setState("error");
          router.replace("/login");
        }
      });
    return () => {
      active = false;
      window.removeEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    };
  }, [router]);

  if (state === "loading") {
    return (
      <main className="auth-loading" aria-label="正在验证管理员权限">
        <Loader2 className="animate-spin" size={24} />
      </main>
    );
  }
  if (state === "forbidden") {
    return (
      <main className="auth-loading">
        <div className="text-center">
          <ShieldAlert className="mx-auto mb-3 text-error" size={32} />
          <p>无权访问管理后台</p>
        </div>
      </main>
    );
  }
  if (state === "error")
    return (
      <main className="auth-loading">
        <p>会话已失效，正在返回登录页</p>
      </main>
    );
  return children;
}
