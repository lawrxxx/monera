"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** QR of the bare address (no EIP-681 URI: wallets disagree on chain handling, and the network warning matters more). */
export function AddressQR({ value }: { value: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toString(value, { type: "svg", margin: 0, color: { dark: "#172B3A", light: "#00000000" }, errorCorrectionLevel: "M" }).then(setSvg).catch(() => setSvg(null));
  }, [value]);
  return <div className="size-44 [&>svg]:size-full" aria-label={`QR code for ${value}`} role="img" dangerouslySetInnerHTML={svg ? { __html: svg } : undefined} />;
}
