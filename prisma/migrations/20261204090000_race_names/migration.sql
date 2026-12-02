-- Names racers pick for one race only ({ userId: name }); profiles untouched.
ALTER TABLE "Race" ADD COLUMN "racerNames" JSONB;
