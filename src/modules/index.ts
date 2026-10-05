import { moduleRegistry } from "../core/modules/registry";
import { threeDModule } from "./three-d";
import { brainModule } from "./brain";
import { browserModule } from "./browser";
import { codeModule } from "./code";
import { filesModule } from "./files";
import { notesModule } from "./notes";
import { keyboardModule } from "./keyboard";
import { settingsModule } from "./settings";
import { storeModule } from "./store";

/**
 * The apps that ship with BrainOS. Adding one means creating a folder with a
 * module definition and listing it here. Apps installed from the Store are
 * registered separately, by `core/apps`.
 */
export function registerBuiltinModules(): void {
  for (const module of [
    codeModule,
    threeDModule,
    keyboardModule,
    browserModule,
    filesModule,
    storeModule,
    brainModule,
    settingsModule,
    notesModule,
  ]) {
    moduleRegistry.register(module);
  }
}
