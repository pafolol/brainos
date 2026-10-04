import { moduleRegistry } from "../core/modules/registry";
import { threeDModule } from "./three-d";
import { brainModule } from "./brain";
import { browserModule } from "./browser";
import { codeModule } from "./code";
import { filesModule } from "./files";
import { notesModule } from "./notes";
import { settingsModule } from "./settings";
import { terminalModule } from "./terminal";

/**
 * The apps that ship with BrainOS. Adding one means creating a folder with a
 * module definition and listing it here; a third-party module would call
 * `moduleRegistry.register` itself.
 */
export function registerBuiltinModules(): void {
  for (const module of [
    codeModule,
    threeDModule,
    browserModule,
    filesModule,
    terminalModule,
    brainModule,
    settingsModule,
    notesModule,
  ]) {
    moduleRegistry.register(module);
  }
}
