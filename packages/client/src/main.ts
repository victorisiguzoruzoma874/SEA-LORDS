// AHOY client entry. Owner: lead. Wires the network, the store, the 3D world, the UI, audio and the tutorial together.
import { Connection } from './net/connection';
import { Store } from './state/store';
import { createWorld } from './world/index';
import { loadAxeCaptain } from './world/characters/axe-captain';
import { createUI } from './ui/index';
import { createAudio } from './audio/index';
import { createTutorial } from './tutorial/index';
import { startPlatform } from './platform/viewport';
import './ui/styles.css';
import './ui/theme.css';
import './ui/responsive-lobby.css';
import './ui/responsive-hud.css';
import './ui/campaign.css';
import './ui/clock.css';
import './ui/world-map.css';
import './ui/dive.css';

if (new URLSearchParams(location.search).get('ships') === '1') {
  import('./world/ship-viewer').then(m => m.createShipViewer());
} else if (new URLSearchParams(location.search).get('models') === '1') {
  import('./world/model-viewer').then(m => m.createModelViewer());
} else if (new URLSearchParams(location.search).get('treelab') === '1') {
  import('./world/tree-lab').then(m => m.createTreeLab());
} else if (new URLSearchParams(location.search).get('island')) {
  import('./world/island-viewer').then(m => m.createIslandViewer());
} else {
const store = new Store();
const net = new Connection(store);
startPlatform(store); // <html> --vvh / --kb-inset / data-orient / data-device / data-mode, zoom guards, rotate hint

void loadAxeCaptain();   // the Sea Lord is drawn only once his model is here, so fetch it before anything else
createWorld(document.getElementById('world')!, store, net);
createUI(document.getElementById('ui')!, store, net);
createAudio(store);
createTutorial(document.getElementById('tutorial')!, store, net);

net.connect();
}
