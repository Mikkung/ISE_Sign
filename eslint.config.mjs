import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "presentation-build/**",
    ".uat/**",
    "next-env.d.ts",
    "tsconfig.tsbuildinfo",
    "**/*-DESKTOP-LS4UT3U.*"
  ])
]);
