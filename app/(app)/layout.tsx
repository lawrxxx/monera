import { WalletProvider } from "@/components/wallet/wallet-provider";
import { AppShell } from "@/components/layout/app-shell";
import { PasskeyGate } from "@/components/wallet/passkey-gate";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <WalletProvider>
      <AppShell>{children}</AppShell>
      <PasskeyGate />
    </WalletProvider>
  );
}
