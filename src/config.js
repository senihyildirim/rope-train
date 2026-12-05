// Shared constants for Rope Train.

export const COLORS = {
  blue: '#2f93ff',
  red: '#f4483f',
  yellow: '#ffcc12',
  green: '#3fc43a',
  purple: '#a258ff',
  orange: '#ff8426',
};

export const COLOR_LABELS = {
  blue: 'BLUE',
  red: 'RED',
  yellow: 'YELLOW',
  green: 'GREEN',
  purple: 'PURPLE',
  orange: 'ORANGE',
};

export const STORAGE_KEY = 'ropetrain.save.v1';
export const START_COINS = 500;

// World sizes. The board lies in the (x, y) plane and z comes up out of it
// toward the player. One grid cell is one unit.
export const CELL = 1;
export const CAR_LEN = 0.8; // a locomotive or wagon, buffer to buffer
export const AXLE = 0.26; // distance from the middle of a car to each of its axles
