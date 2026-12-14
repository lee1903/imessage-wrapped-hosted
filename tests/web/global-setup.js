// Generates the synthetic chat.db / contacts.vcf fixtures (no real data) before the browser tests.
import { execFileSync } from "node:child_process";
export default function () {
  execFileSync("python3", ["tests/fixture.py", "tests/.fixtures"], { stdio: "inherit" });
}
