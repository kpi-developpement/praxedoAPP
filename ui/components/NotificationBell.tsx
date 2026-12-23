"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "@/lib/api";
import { isMine } from "@/lib/myRuns";
import type { Notification } from "@/lib/types";

export default function NotificationBell() {
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    api.notifications().then((r) => {
      // Les notifications d'un run ne s'affichent que dans le navigateur qui l'a lancé.
      const mine = r.items.filter((n) => n.runId == null || isMine(n.runId));
      setItems(mine);
      setUnread(mine.filter((n) => !n.read).length);
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && unread > 0) {
      await api.readAllNotifications().catch(() => undefined);
      setUnread(0);
    }
  };

  return (
    <div className="bell" ref={ref} style={{ position: "relative" }}>
      <button className="nav-icon" onClick={toggle} aria-label="Notifications" title="Notifications">
        <Bell size={17} />
        {unread > 0 && <span className="count">{unread}</span>}
      </button>
      {open && (
        <div className="notif-panel">
          {items.length === 0 && <div className="empty">Aucune notification</div>}
          {items.map((n) => (
            <div key={n.id} className={`notif ${n.read ? "" : "unread"}`}>
              <div className="row">
                <span className={`badge ${n.level}`}>{n.level}</span>
                <strong className="small">{n.title}</strong>
              </div>
              {n.message && <div className="small" style={{ marginTop: 4 }}>{n.message}</div>}
              <div className="row small muted" style={{ marginTop: 4 }}>
                {new Date(n.createdAt).toLocaleString("fr-FR")}
                {n.runId && <Link href={`/runs/${n.runId}`} onClick={() => setOpen(false)}>Voir le run #{n.runId}</Link>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
