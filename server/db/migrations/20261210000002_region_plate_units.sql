CREATE TABLE IF NOT EXISTS region_plate_units (
  region_id uuid NOT NULL CONSTRAINT region_plate_units_region_id_fkey REFERENCES regions(id) ON DELETE CASCADE,
  unit text NOT NULL,
  CONSTRAINT region_plate_units_pkey PRIMARY KEY (region_id, unit)
);
