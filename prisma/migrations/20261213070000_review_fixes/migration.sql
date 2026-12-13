-- Fixes from the Phase 3-6 review: admin record columns, 30-day
-- suspensions, ID document retention, and constraints against races.

-- AlterTable
ALTER TABLE "professional_profiles" ADD COLUMN     "reviewed_at" TIMESTAMPTZ,
ADD COLUMN     "reviewed_by" INTEGER;

-- AlterTable
ALTER TABLE "properties" ADD COLUMN     "reviewed_at" TIMESTAMPTZ,
ADD COLUMN     "reviewed_by" INTEGER;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "account_status_changed_at" TIMESTAMPTZ,
ADD COLUMN     "account_status_changed_by" INTEGER,
ADD COLUMN     "suspended_until" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "verification_documents" ADD COLUMN     "file_deleted_at" TIMESTAMPTZ,
ALTER COLUMN "file_url" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "strikes_viewing_id_key" ON "strikes"("viewing_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_account_status_changed_by_fkey" FOREIGN KEY ("account_status_changed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_profiles" ADD CONSTRAINT "professional_profiles_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "properties" ADD CONSTRAINT "properties_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------- Added by hand (Prisma can't express these) ----------

-- One open viewing per consumer and listing, even when two bookings arrive
-- at the same moment (the service's check alone can't stop that race)
CREATE UNIQUE INDEX "viewings_one_open_per_consumer_key" ON "viewings"("property_id", "consumer_id")
  WHERE "status" IN ('REQUESTED', 'CONFIRMED');

-- A document's file reference is only emptied by the retention job, which
-- records when it did so
ALTER TABLE "verification_documents" ADD CONSTRAINT "verification_documents_file_check"
  CHECK ("file_url" IS NOT NULL OR "file_deleted_at" IS NOT NULL);
