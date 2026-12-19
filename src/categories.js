// Which carousel(s) each game belongs to. A game can belong to more than one specific category;
// the generic "Todos da Steam" / "Todos da PSN" carousels are built by the page from the store itself.

// STEAM: store tag ids (data-ds-tagids of each search result) -> category.
const STEAM_TAGS = {
  'Ação e Aventura': [19, 21],       // Action, Adventure
  'RPG e Mundo Aberto': [122, 1695], // RPG, Open World
  'Indie e Estratégia': [492, 9],    // Indie, Strategy
};

// PSN: the deals list has no genre data, so games are matched by title. These lists are a heuristic:
// edit them freely (a game with no match still appears in "Todos da PSN").
const PSN_RULES = {
  'Exclusivos e Narrativa': /\b(god of war|horizon (zero dawn|forbidden west)|spider-man|the last of us|uncharted|ghost of (tsushima|y[oō]tei)|gran turismo|ratchet|returnal|demon'?s souls|astro bot|bloodborne|days gone|death stranding|until dawn|detroit: become human|heavy rain|beyond: two souls|life is strange|the walking dead|red dead|the witcher|cyberpunk|alan wake|control|the quarry|telltale|kena|stray|firewatch|edith finch)\b/i,
  'Ação e Combate': /\b(call of duty|battlefield|assassin'?s creed|mortal kombat|tekken|street fighter|dragon ball|naruto|devil may cry|resident evil|doom|wolfenstein|far cry|batman|sniper|ninja gaiden|nioh|elden ring|dark souls|sekiro|monster hunter|bayonetta|metal gear|hitman|dying light|dead island|saints row|borderlands|grand theft auto|mad max|shadow of (mordor|war)|lego|warriors|samurai|fighter|fighting)\b/i,
  'Multiplayer e Cooperativo': /\b(co-?op|multiplayer|online|party|overcooked|fortnite|minecraft|fifa|ea sports|nba 2k|madden|rocket league|it takes two|fall guys|apex legends|warzone|rainbow six|the crew|forza|among us|raft|phasmophobia|payday|left 4 dead|back 4 blood|helldivers|warframe|destiny|diablo|borderlands)\b/i,
};

export const steamCategories = (tagIds) =>
  Object.keys(STEAM_TAGS).filter((name) => STEAM_TAGS[name].some((id) => tagIds.includes(id)));

export const psnCategories = (title) => Object.keys(PSN_RULES).filter((name) => PSN_RULES[name].test(title));