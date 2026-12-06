// Story mission definitions. All characters/events are original fiction.
// Step types: dialogue, goto, steal, collect, kill, escape, survive, wait.
// Landmark keys must exist in city.landmarks.

export const MISSIONS = [
  {
    id: 'first_light',
    title: 'FIRST LIGHT',
    contact: 'RICO',
    summary: 'Rico wants to see you at the Neon Palms. Try not to die on the way.',
    reward: 300,
    startAt: 'safehouse',
    intro: [
      { speaker: 'RICO', text: 'Rookie. Word is you got off the bus with eleven dollars and a bad attitude.' },
      { speaker: 'RICO', text: 'Sunset City eats people like you. Unless you know where to stand.' },
      { speaker: 'RICO', text: 'Come find me at the Neon Palms on the Strip. And bring wheels — nobody walks in this town.' },
    ],
    steps: [
      { type: 'goto', target: 'club', radius: 4.5, text: 'Meet Rico at the Neon Palms' },
      { type: 'dialogue', text: 'Talk to Rico', lines: [
        { speaker: 'RICO', text: 'There he is. The last honest man in Sunset City.' },
        { speaker: 'RICO', text: "Here's the deal. My garage needs a car that isn't exactly mine. You need money." },
        { speaker: 'RICO', text: "Grab any set of wheels and bring it to the garage on the south side. We'll call it a first date." },
      ] },
      { type: 'goto', target: 'garage', radius: 4.5, requireVehicle: true, text: 'Steal a car and drive it to the garage' },
      { type: 'dialogue', text: 'Drop the car off', lines: [
        { speaker: 'RICO', text: "See? You're a natural. Don't let the paint job fool you — this city rewards initiative." },
        { speaker: 'RICO', text: "Three hundred. Spend it on something that doesn't talk back. There's more where that came from." },
      ] },
    ],
    outro: 'Rico slides a folded bill across the bar and vanishes toward the back room.',
    successText: 'THE CITY HAS A PLACE FOR YOU',
  },
  {
    id: 'repo_man',
    title: 'REPO MAN',
    contact: 'RICO',
    summary: 'Recover a very specific Stallion from a lot that does not want it recovered.',
    reward: 600,
    startAt: 'garage',
    intro: [
      { speaker: 'RICO', text: "New job. A client's Stallion is sitting in a repo lot near the Strip. It should be in my garage by sunrise." },
      { speaker: 'RICO', text: "Small problem: the lot owner called the cops about a 'suspiciously handsome repo agent'. That would be you." },
    ],
    steps: [
      { type: 'goto', target: 'repo_lot', radius: 4.5, text: 'Find the repo lot' },
      { type: 'steal', target: 'repo_lot', model: 'stallion', color: '#c8a24b', label: 'THE STALLION', heat: 2, timeLimit: 200, text: 'Steal the Stallion (the cops are on the way)' },
      { type: 'goto', target: 'garage', radius: 5, requireMissionVehicle: true, timeLimit: 200, text: 'Deliver the Stallion to the garage intact' },
    ],
    outro: 'Rico pops the trunk, sees the case inside, and suddenly looks ten years younger.',
    successText: 'REPO PROFESSIONAL',
    failVehicleText: 'The Stallion was totaled. Rico is not pleased.',
  },
  {
    id: 'hot_lunch',
    title: 'HOT LUNCH',
    contact: 'MONA',
    summary: 'A package needs to cross town fast. The clock is running and the cops are nosy.',
    reward: 800,
    startAt: 'club',
    intro: [
      { speaker: 'MONA', text: "You're the new runner? Cute. I'm Mona. I own the Neon Palms — and several things that don't technically exist." },
      { speaker: 'MONA', text: "I need a package from the docks delivered to the beach party before the sunset crowd gets bored." },
      { speaker: 'MONA', text: "It's hot. So drive fast, drive quiet, and don't open it. Understood, sunshine?" },
    ],
    steps: [
      { type: 'goto', target: 'docks', radius: 5, text: 'Collect the package at the docks' },
      { type: 'collect', target: 'docks', label: 'MONA\'S PACKAGE', text: 'Pick up the package' },
      { type: 'goto', target: 'beach', radius: 5.5, timeLimit: 110, text: 'Deliver the package to the beach party' },
    ],
    outro: 'Mona tips you with a wink and somebody else\'s money.',
    successText: 'SPECIAL DELIVERY',
    failTimeText: 'The sunset crowd moved on. Mona did not take it well.',
  },
  {
    id: 'neon_palms_cleanup',
    title: 'NEON PALMS CLEANUP',
    contact: 'MONA',
    summary: 'A crew is shaking down the club. Show them the door — permanently.',
    reward: 1200,
    startAt: 'alley',
    intro: [
      { speaker: 'MONA', text: "Bad news, sunshine. Some out-of-town crew decided the Neon Palms pays protection money now." },
      { speaker: 'MONA', text: "They're in the alley behind the club. Five of them. I'd call the police but half of them are already on my payroll." },
      { speaker: 'MONA', text: 'Clear them out. Loud is fine. Just don\'t redecorate my parking lot with anybody I know.' },
    ],
    steps: [
      { type: 'kill', target: 'alley', count: 5, radius: 26, text: 'Take out the crew in the alley' },
      { type: 'escape', heat: 2, text: 'Lose the cops' },
    ],
    outro: '"Not bad for a tourist," Mona says, handing you an envelope.',
    successText: 'PALMS PROTECTED',
  },
  {
    id: 'van_job',
    title: 'THE VAN JOB',
    contact: 'RICO',
    summary: 'An armored van is parked behind the precinct. That is either a challenge or a trap.',
    reward: 2500,
    startAt: 'garage',
    intro: [
      { speaker: 'RICO', text: "It's a big one. There's an armored van parked behind the precinct. Escort duty for a court transfer." },
      { speaker: 'RICO', text: "It won't stay there long. Bring it to the garage and don't stop until you're inside those doors." },
      { speaker: 'RICO', text: "Three stars minimum, probably five cops with something to prove. You wanted to be somebody in this city." },
    ],
    steps: [
      { type: 'goto', target: 'police', radius: 5, text: 'Get a look at the precinct garage' },
      { type: 'steal', target: 'police', model: 'armored', color: '#3f4a58', label: 'THE ARMORED VAN', heat: 3, timeLimit: 240, text: 'Steal the armored van from the precinct' },
      { type: 'goto', target: 'garage', radius: 5, requireMissionVehicle: true, timeLimit: 240, text: 'Deliver the van to Rico\'s garage' },
    ],
    outro: 'The van door opens. Rico looks inside and laughs until he has to sit down.',
    successText: 'HEAVY LIFTING',
    failVehicleText: 'The armored van is wrecked. The doors won\'t open now.',
  },
  {
    id: 'last_call',
    title: 'LAST CALL',
    contact: 'MONA',
    summary: 'Everyone you have made enemies of wants a word. Make sure the last word is yours.',
    reward: 5000,
    startAt: 'stadium',
    intro: [
      { speaker: 'MONA', text: "Sunshine, we have a problem. Rico sold the van's contents to everyone in the city at once. Then he left town." },
      { speaker: 'MONA', text: "The crew from the alley, the precinct, and a very unhappy impound crew are all coming to the stadium." },
      { speaker: 'MONA', text: "This is the part where you decide what kind of legend you want to be. I'll keep the lights on." },
      { speaker: 'RICO', text: "Wasn't personal, kid. Just business. — R." },
    ],
    steps: [
      { type: 'survive', target: 'stadium', duration: 65, text: 'Survive the ambush at the stadium', heat: 2, waves: 7 },
      { type: 'escape', text: 'Lose the heat' },
      { type: 'goto', target: 'safehouse', radius: 5, text: 'Get home and lay low' },
    ],
    outro: 'The sunrise hits the windows of your apartment. The city is still here. So are you.',
    successText: 'SUNSET CITY IS YOURS',
    finale: true,
  },
];

export const MISSION_BY_ID = Object.fromEntries(MISSIONS.map((m) => [m.id, m]));

export const LOADING_TIPS = [
  'Press F next to any car to steal it. The city is yours — if you can keep it.',
  'RMB aims. Aiming tightens your spread and puts the camera over your shoulder.',
  'A wanted star means the police are looking for you. Break line of sight to hide.',
  'The longer you evade the police, the faster your wanted level cools down.',
  'Mixtapes are hidden all over the city. Ten of them buys you serious respect.',
  'Gun shops sell ammo and armor. Hospitals patch you up for a price.',
  'Cars can be used as weapons. So can walls. Physics is undefeated.',
  'Rico pays well, but Rico is not your friend. Nobody in this city is.',
  'Night is when the neon comes out. It is also when the worst drivers come out.',
  'You can swim, but the ocean does not care about your reputation.',
  'Handbrake + steer = style. Style is its own reward.',
  'The minimap rotates with you. The police on it do not wait.',
  'Every mission marker is a choice. Every choice has a wanted level attached.',
  'If the police helicopter shows up, you have officially made it.',
  'Stuck? The pause menu has a CHEATS screen. No judgement.',
  'Open the city map with M, scroll to zoom, and click anywhere to place a waypoint.',
  'The gun shop keeps upgrading its stock: SMG, shotgun, carbine, sniper, grenade launcher.',
  'Police stars are harder to shake now. Get real distance, then stay out of sight.',
];

export const CHARACTERS = {
  RICO: { name: 'RICO', color: '#ffd34d' },
  MONA: { name: 'MONA', color: '#ff7aa8' },
};
