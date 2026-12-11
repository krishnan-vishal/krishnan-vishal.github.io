import * as migration_20261211_072629_secondary_initial from './20261211_072629_secondary_initial';

export const migrations = [
  {
    up: migration_20261211_072629_secondary_initial.up,
    down: migration_20261211_072629_secondary_initial.down,
    name: '20261211_072629_secondary_initial'
  },
];
