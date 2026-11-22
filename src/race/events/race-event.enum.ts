/** Socket.IO event names on the `/race` namespace. */
export enum RaceEvents {
  // client → server (acknowledged with { ok, data | error })
  /** Subscribe to a race's updates without taking part. */
  WATCH = 'race:watch',
  JOIN = 'race:join',
  LEAVE = 'race:leave',
  START = 'race:start',
  PROGRESS = 'race:progress',
  FINISH = 'race:finish',
  MESSAGE = 'race:message',

  // server → room
  STATE = 'race:state',
  // PROGRESS and MESSAGE are also broadcast with the same names.
}
