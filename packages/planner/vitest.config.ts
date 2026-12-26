import { defineConfig } from "vitest/config";
// The IFC converter's files import each other without extensions, which plain Node refuses; Next bundles it, tests inline it.
export default defineConfig({ test: { server: { deps: { inline: [/@pascal-app\/ifc-converter/] } } } });
