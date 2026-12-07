import "dotenv/config";
import fs from "fs";
import path from "path";
import stripJsonComments from "strip-json-comments";
import { extractRules } from "../apix/rules";

const CONFIG_FILE = path.resolve(process.cwd(), "config.rules.jsonc");

interface RulesConfig {
  rules?: {
    outputFile?: string;
  };
  scraper?: {
    outputFile?: string;
  };
}

function loadConfig(): RulesConfig {
  const raw = fs.readFileSync(CONFIG_FILE, "utf8");
  return JSON.parse(stripJsonComments(raw)) as RulesConfig;
}

const config = loadConfig();
const OUTPUT_FILE = path.resolve(
  process.cwd(),
  config.rules?.outputFile ??
    config.scraper?.outputFile ??
    ".scrapedrules.json",
);

extractRules()
  .then((rules) => {
    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(rules, null, 2), "utf8");
    console.log(`Extracted ${rules.length} rules → ${OUTPUT_FILE}`);
  })
  .catch((err: Error) => {
    console.error(err.message);
    process.exit(1);
  });
