import { readFileSync } from "fs";
import { join } from "path";
import { ApixResponse } from "../../apix/http";

export function fixtureData(rel: string): any {
  return JSON.parse(readFileSync(join(__dirname, rel), "utf8"));
}

export function fixtureResponse(rel: string): ApixResponse {
  return { status: 200, headers: {}, data: fixtureData(rel) };
}
