import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { OpenTabNotice } from "@/components/agent/open-tab-notice";

describe("automatic conversion pop-up", () => {
  it("explains the limitation and offers continue / cancel", () => {
    const html = renderToStaticMarkup(<OpenTabNotice open onContinue={() => {}} onCancel={() => {}} />).replace(/&#x27;/g, "'");
    expect(html).toContain("only works while monera is open");
    expect(html).toContain("If you close the browser or leave monera, automatic conversion stops");
    expect(html).toContain("Your wallet and your money stay safe on the Celo network");
    expect(html).toContain("I understand, continue");
    expect(html).toContain("Cancel");
    expect(html).toContain('role="dialog"');
  });
  it("renders nothing until the user tries to turn it on", () => {
    expect(renderToStaticMarkup(<OpenTabNotice open={false} onContinue={() => {}} onCancel={() => {}} />)).toBe("");
  });
});
