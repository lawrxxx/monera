"use client";
import { useState } from "react";
import Link from "next/link";
import { Logo } from "@/components/shared/logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface SimEvent { step: number; title: string; detail: string; outcome: string; simulated: true }

export default function Demo() {
  const [floor, setFloor] = useState("");
  const [market, setMarket] = useState("1440");
  const [events, setEvents] = useState<SimEvent[] | null>(null);
  return (
    <div className="min-h-dvh">
      <div className="bg-[repeating-linear-gradient(45deg,#f6e3de,#f6e3de_10px,#efd2ca_10px,#efd2ca_20px)] px-4 py-2 text-center text-xs font-semibold uppercase tracking-[0.14em] text-danger">Simulated demo · no blockchain transactions · no real quotes</div>
      <header className="border-b rule">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-4 sm:px-6">
          <Link href="/"><Logo /></Link>
          <Button asChild size="sm" variant="dark"><Link href="/start">Use the real app</Link></Button>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <h1 className="text-[32px] font-semibold tracking-[-0.02em] text-petrol">Backup demo</h1>
        <p className="mt-2 max-w-2xl text-ink-muted">
          For when the network is unreliable. This runs monera&apos;s real decision engine against scripted market responses. It never calls Textile, Altana or Celo, and every line below is simulated. The live product records real transaction hashes instead.
        </p>
        <div className="mt-8 grid gap-4 border-y rule py-5 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div><Label htmlFor="mk">Scripted market rate (local per USD₮)</Label><Input id="mk" className="mt-1.5" value={market} onChange={(e) => setMarket(e.target.value)} /></div>
          <div><Label htmlFor="fl">Your rate floor (optional)</Label><Input id="fl" className="mt-1.5" placeholder="none" value={floor} onChange={(e) => setFloor(e.target.value)} /></div>
          <Button onClick={async () => {
            const r = await fetch("/api/demo/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rateFloor: floor ? Number(floor) : null, marketRate: Number(market) || 1440 }) });
            setEvents((await r.json()).events);
          }}>Run simulation</Button>
        </div>
        {events && (
          <ol className="mt-8 border-t rule">
            {events.map((e) => (
              <li key={e.step} className="grid grid-cols-[2.5rem_1fr_auto] gap-4 border-b rule py-4">
                <span className="num font-mono text-xs text-ink-muted">{String(e.step).padStart(2, "0")}</span>
                <div>
                  <p className="font-medium">{e.title} <Badge tone="sim" className="ml-1">Simulated</Badge></p>
                  <p className="mt-0.5 text-sm text-ink-muted">{e.detail}</p>
                </div>
                <span className="font-mono text-xs uppercase text-petrol">{e.outcome}</span>
              </li>
            ))}
          </ol>
        )}
      </main>
    </div>
  );
}
