export const videoPerk = 'video-studio';
export const videoUpgrade = 'video-studio-plus';
export const videoPlacements = ['nameplate', 'banner'];
export const artworkCategories = ['avatar','frame','banner','nameplate','background','badge'];
export const videoPlans = {
  none:{ slots:0, seconds:0, maxBytes:0 },
  [videoPerk]:{ slots:2, seconds:30, maxBytes:12 * 1024 ** 2 },
  [videoUpgrade]:{ slots:6, seconds:60, maxBytes:24 * 1024 ** 2 },
};

export const shopItems = [
  { id:'horizon-nameplate', category:'nameplate', name:'Event Horizon', amountPaise:8900, description:'A luminous disk swirls around a black hole.' },
  { id:'aurora-veil', category:'nameplate', name:'Aurora Veil', amountPaise:6900, description:'Northern lights ripple above snowy peaks.' },
  { id:'sakura-drift', category:'nameplate', name:'Sakura Drift', amountPaise:5900, description:'Cherry blossoms drift across a rose moon.' },
  { id:'ion-storm', category:'nameplate', name:'Ion Storm', amountPaise:6900, description:'Lime lightning forks across a neon landscape.' },
  { id:'glacial-pulse', category:'nameplate', name:'Glacial Pulse', amountPaise:6900, description:'Icy blue crystal facets catch the light.' },
  { id:'ember-circuit', category:'nameplate', name:'Ember Circuit', amountPaise:5900, description:'Copper traces flare around a molten core.' },
  { id:'moonwake', category:'nameplate', name:'Moonwake', amountPaise:6500, description:'Moonlight shimmers across a nocturnal sea.' },
  { id:'gilded-bloom', category:'nameplate', name:'Gilded Bloom', amountPaise:7500, description:'A gold-edged blossom opens among drifting embers.' },
  { id:'violet-signal', category:'nameplate', name:'Violet Signal', amountPaise:1500, description:'Violet starlight spills through a distant nebula.' },
  { id:'icewire', category:'nameplate', name:'Icewire', amountPaise:3000, description:'Frosted lines sweep across a glacial network.' },
  { id:'nova-forge', category:'nameplate', name:'Nova Forge', amountPaise:4500, description:'Heat and sparks glow around a stellar forge.' },
  { id:'aurora', category:'frame', name:'Aurora', amountPaise:2000, effect:'Animated' },
  { id:'obsidian', category:'frame', name:'Obsidian', amountPaise:4000, effect:'Animated' },
  { id:'solar-orbit', category:'frame', name:'Solar Orbit', amountPaise:6900, effect:'3D · Animated' },
  { id:'starfall', category:'banner', name:'Starfall', amountPaise:4900, effect:'Animated' },
  { id:'event-horizon', category:'banner', name:'Event Horizon', amountPaise:7900, effect:'3D · Animated' },
  { id:'nebula', category:'background', name:'Nebula', amountPaise:2500, effect:'Animated' },
  { id:'night-grid', category:'background', name:'Night Grid', amountPaise:5000, effect:'3D · Animated' },
  { id:videoPerk, category:'perk', name:'Video Uploads', amountPaise:9900, plan:videoPlans[videoPerk] },
  { id:videoUpgrade, category:'perk', name:'Video Uploads Plus', amountPaise:14900, plan:videoPlans[videoUpgrade], requires:videoPerk },
];
