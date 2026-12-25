// Starts the player with the clips the page's media/*.js files have added (run.ts writes the page).
import { player, type ClipData } from './player.ts';

const page = window as unknown as { OVERLAY: ClipData[]; overlay: ReturnType<typeof player> };
page.overlay = player(page.OVERLAY);
