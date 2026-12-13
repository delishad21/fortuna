-- A friend's part of spending. On an IOU the entry itself holds my part.
-- Non-cash offsets and write-offs never create phantom wallet movements.
CREATE TABLE trip_cost_parts (
  entry_id TEXT NOT NULL REFERENCES trip_entries(id) ON DELETE CASCADE ON UPDATE CASCADE,
  participant_id TEXT NOT NULL REFERENCES trip_participants(id) ON DELETE NO ACTION ON UPDATE CASCADE,
  local_amount DECIMAL(14,4) NOT NULL DEFAULT 0,
  closed_local DECIMAL(14,4) NOT NULL DEFAULT 0,
  closed_base DECIMAL(14,4) NOT NULL DEFAULT 0,
  resolved_base DECIMAL(14,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (entry_id, participant_id)
);
CREATE INDEX trip_cost_parts_participant_id_idx ON trip_cost_parts(participant_id);
