-- CreateEnum
CREATE TYPE "Role" AS ENUM ('CONSUMER', 'PROFESSIONAL', 'ADMIN');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'DISABLED');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "DocumentType" AS ENUM ('PRC_ID', 'GOVERNMENT_ID');

-- CreateEnum
CREATE TYPE "InquiryStatus" AS ENUM ('NEW', 'READ', 'RESPONDED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ViewingStatus" AS ENUM ('REQUESTED', 'CONFIRMED', 'DECLINED', 'CANCELLED', 'COMPLETED', 'NO_SHOW');

-- CreateEnum
CREATE TYPE "StrikeReason" AS ENUM ('LATE_CANCEL', 'LAST_MINUTE_CANCEL', 'NO_SHOW', 'FAKE_LISTING', 'MISCONDUCT');

-- CreateTable
CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "full_name" VARCHAR(100) NOT NULL,
    "email" VARCHAR(150) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "phone" VARCHAR(20),
    "role" "Role" NOT NULL DEFAULT 'CONSUMER',
    "account_status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "email_verified_at" TIMESTAMPTZ,
    "booking_banned_until" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "professional_profiles" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "license_number" VARCHAR(100) NOT NULL,
    "agency_name" VARCHAR(100),
    "phone" VARCHAR(20) NOT NULL,
    "verification_status" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "professional_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_verifications" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "code_hash" VARCHAR(255) NOT NULL,
    "attempts" SMALLINT NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "used_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_two_factor" (
    "user_id" INTEGER NOT NULL,
    "secret_encrypted" TEXT NOT NULL,
    "enabled_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_two_factor_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "backup_codes" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "code_hash" VARCHAR(255) NOT NULL,
    "used_at" TIMESTAMPTZ,

    CONSTRAINT "backup_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_documents" (
    "id" SERIAL NOT NULL,
    "professional_id" INTEGER NOT NULL,
    "document_type" "DocumentType" NOT NULL,
    "file_url" VARCHAR(300) NOT NULL,
    "status" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "reviewed_by" INTEGER,
    "reviewed_at" TIMESTAMPTZ,
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "regions" (
    "id" SERIAL NOT NULL,
    "psgc_code" VARCHAR(10) NOT NULL,
    "name" VARCHAR(100) NOT NULL,

    CONSTRAINT "regions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provinces" (
    "id" SERIAL NOT NULL,
    "region_id" INTEGER NOT NULL,
    "psgc_code" VARCHAR(10) NOT NULL,
    "name" VARCHAR(100) NOT NULL,

    CONSTRAINT "provinces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cities_municipalities" (
    "id" SERIAL NOT NULL,
    "province_id" INTEGER NOT NULL,
    "psgc_code" VARCHAR(10) NOT NULL,
    "name" VARCHAR(100) NOT NULL,

    CONSTRAINT "cities_municipalities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "barangays" (
    "id" SERIAL NOT NULL,
    "city_municipality_id" INTEGER NOT NULL,
    "psgc_code" VARCHAR(10) NOT NULL,
    "name" VARCHAR(100) NOT NULL,

    CONSTRAINT "barangays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "property_types" (
    "id" SERIAL NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "requires_floor_area" BOOLEAN NOT NULL DEFAULT false,
    "requires_lot_area" BOOLEAN NOT NULL DEFAULT false,
    "requires_rooms" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "property_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_types" (
    "id" SERIAL NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "price_unit" VARCHAR(30) NOT NULL,

    CONSTRAINT "listing_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_statuses" (
    "id" SERIAL NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "is_public" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "listing_statuses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_type_statuses" (
    "listing_type_id" INTEGER NOT NULL,
    "listing_status_id" INTEGER NOT NULL,

    CONSTRAINT "listing_type_statuses_pkey" PRIMARY KEY ("listing_type_id","listing_status_id")
);

-- CreateTable
CREATE TABLE "properties" (
    "id" SERIAL NOT NULL,
    "professional_id" INTEGER NOT NULL,
    "barangay_id" INTEGER NOT NULL,
    "property_type_id" INTEGER NOT NULL,
    "listing_type_id" INTEGER NOT NULL,
    "listing_status_id" INTEGER NOT NULL,
    "title" VARCHAR(100) NOT NULL,
    "description" TEXT NOT NULL,
    "price" DECIMAL(14,2) NOT NULL,
    "floor_area" DECIMAL(10,2),
    "lot_area" DECIMAL(10,2),
    "bedrooms" SMALLINT,
    "bathrooms" SMALLINT,
    "address_line" VARCHAR(150),
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "properties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "property_images" (
    "id" SERIAL NOT NULL,
    "property_id" INTEGER NOT NULL,
    "image_url" VARCHAR(300) NOT NULL,
    "display_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "property_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "favorites" (
    "user_id" INTEGER NOT NULL,
    "property_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "favorites_pkey" PRIMARY KEY ("user_id","property_id")
);

-- CreateTable
CREATE TABLE "inquiries" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "property_id" INTEGER NOT NULL,
    "message" TEXT NOT NULL,
    "inquiry_status" "InquiryStatus" NOT NULL DEFAULT 'NEW',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "inquiries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "viewings" (
    "id" SERIAL NOT NULL,
    "property_id" INTEGER NOT NULL,
    "consumer_id" INTEGER NOT NULL,
    "scheduled_at" TIMESTAMPTZ NOT NULL,
    "status" "ViewingStatus" NOT NULL DEFAULT 'REQUESTED',
    "consumer_note" TEXT,
    "confirmed_at" TIMESTAMPTZ,
    "cancelled_at" TIMESTAMPTZ,
    "cancelled_by" INTEGER,
    "cancellation_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "viewings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "strikes" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "viewing_id" INTEGER,
    "reason" "StrikeReason" NOT NULL,
    "points" SMALLINT NOT NULL,
    "issued_by" INTEGER,
    "issued_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "waived_by" INTEGER,
    "waived_at" TIMESTAMPTZ,
    "waive_reason" TEXT,
    "dispute_reason" TEXT,
    "disputed_at" TIMESTAMPTZ,

    CONSTRAINT "strikes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "professional_profiles_user_id_key" ON "professional_profiles"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "professional_profiles_license_number_key" ON "professional_profiles"("license_number");

-- CreateIndex
CREATE INDEX "email_verifications_user_id_idx" ON "email_verifications"("user_id");

-- CreateIndex
CREATE INDEX "backup_codes_user_id_idx" ON "backup_codes"("user_id");

-- CreateIndex
CREATE INDEX "verification_documents_professional_id_idx" ON "verification_documents"("professional_id");

-- CreateIndex
CREATE UNIQUE INDEX "regions_psgc_code_key" ON "regions"("psgc_code");

-- CreateIndex
CREATE UNIQUE INDEX "regions_name_key" ON "regions"("name");

-- CreateIndex
CREATE UNIQUE INDEX "provinces_psgc_code_key" ON "provinces"("psgc_code");

-- CreateIndex
CREATE INDEX "provinces_region_id_idx" ON "provinces"("region_id");

-- CreateIndex
CREATE UNIQUE INDEX "provinces_region_id_name_key" ON "provinces"("region_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "cities_municipalities_psgc_code_key" ON "cities_municipalities"("psgc_code");

-- CreateIndex
CREATE INDEX "cities_municipalities_province_id_idx" ON "cities_municipalities"("province_id");

-- CreateIndex
CREATE UNIQUE INDEX "cities_municipalities_province_id_name_key" ON "cities_municipalities"("province_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "barangays_psgc_code_key" ON "barangays"("psgc_code");

-- CreateIndex
CREATE INDEX "barangays_city_municipality_id_idx" ON "barangays"("city_municipality_id");

-- CreateIndex
CREATE UNIQUE INDEX "barangays_city_municipality_id_name_key" ON "barangays"("city_municipality_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "property_types_code_key" ON "property_types"("code");

-- CreateIndex
CREATE UNIQUE INDEX "listing_types_code_key" ON "listing_types"("code");

-- CreateIndex
CREATE UNIQUE INDEX "listing_statuses_code_key" ON "listing_statuses"("code");

-- CreateIndex
CREATE INDEX "properties_professional_id_idx" ON "properties"("professional_id");

-- CreateIndex
CREATE INDEX "properties_barangay_id_idx" ON "properties"("barangay_id");

-- CreateIndex
CREATE INDEX "properties_listing_status_id_listing_type_id_property_type__idx" ON "properties"("listing_status_id", "listing_type_id", "property_type_id", "price");

-- CreateIndex
CREATE UNIQUE INDEX "property_images_property_id_display_order_key" ON "property_images"("property_id", "display_order");

-- CreateIndex
CREATE INDEX "favorites_property_id_idx" ON "favorites"("property_id");

-- CreateIndex
CREATE INDEX "inquiries_user_id_idx" ON "inquiries"("user_id");

-- CreateIndex
CREATE INDEX "inquiries_property_id_inquiry_status_idx" ON "inquiries"("property_id", "inquiry_status");

-- CreateIndex
CREATE INDEX "viewings_property_id_scheduled_at_idx" ON "viewings"("property_id", "scheduled_at");

-- CreateIndex
CREATE INDEX "viewings_consumer_id_status_idx" ON "viewings"("consumer_id", "status");

-- CreateIndex
CREATE INDEX "strikes_user_id_expires_at_idx" ON "strikes"("user_id", "expires_at");

-- AddForeignKey
ALTER TABLE "professional_profiles" ADD CONSTRAINT "professional_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_verifications" ADD CONSTRAINT "email_verifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_two_factor" ADD CONSTRAINT "admin_two_factor_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backup_codes" ADD CONSTRAINT "backup_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_documents" ADD CONSTRAINT "verification_documents_professional_id_fkey" FOREIGN KEY ("professional_id") REFERENCES "professional_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_documents" ADD CONSTRAINT "verification_documents_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provinces" ADD CONSTRAINT "provinces_region_id_fkey" FOREIGN KEY ("region_id") REFERENCES "regions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cities_municipalities" ADD CONSTRAINT "cities_municipalities_province_id_fkey" FOREIGN KEY ("province_id") REFERENCES "provinces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "barangays" ADD CONSTRAINT "barangays_city_municipality_id_fkey" FOREIGN KEY ("city_municipality_id") REFERENCES "cities_municipalities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_type_statuses" ADD CONSTRAINT "listing_type_statuses_listing_type_id_fkey" FOREIGN KEY ("listing_type_id") REFERENCES "listing_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_type_statuses" ADD CONSTRAINT "listing_type_statuses_listing_status_id_fkey" FOREIGN KEY ("listing_status_id") REFERENCES "listing_statuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "properties" ADD CONSTRAINT "properties_professional_id_fkey" FOREIGN KEY ("professional_id") REFERENCES "professional_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "properties" ADD CONSTRAINT "properties_barangay_id_fkey" FOREIGN KEY ("barangay_id") REFERENCES "barangays"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "properties" ADD CONSTRAINT "properties_property_type_id_fkey" FOREIGN KEY ("property_type_id") REFERENCES "property_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "properties" ADD CONSTRAINT "properties_listing_type_id_listing_status_id_fkey" FOREIGN KEY ("listing_type_id", "listing_status_id") REFERENCES "listing_type_statuses"("listing_type_id", "listing_status_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_images" ADD CONSTRAINT "property_images_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "viewings" ADD CONSTRAINT "viewings_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "viewings" ADD CONSTRAINT "viewings_consumer_id_fkey" FOREIGN KEY ("consumer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "viewings" ADD CONSTRAINT "viewings_cancelled_by_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strikes" ADD CONSTRAINT "strikes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strikes" ADD CONSTRAINT "strikes_viewing_id_fkey" FOREIGN KEY ("viewing_id") REFERENCES "viewings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strikes" ADD CONSTRAINT "strikes_issued_by_fkey" FOREIGN KEY ("issued_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strikes" ADD CONSTRAINT "strikes_waived_by_fkey" FOREIGN KEY ("waived_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------- CHECK constraints (added by hand; Prisma can't express these) ----------
-- A CHECK passes when its expression is NULL, so optional columns are only
-- checked when they have a value.

-- Listings: a price must be positive; areas positive when given; room counts never negative
ALTER TABLE "properties" ADD CONSTRAINT "properties_price_check" CHECK ("price" > 0);
ALTER TABLE "properties" ADD CONSTRAINT "properties_floor_area_check" CHECK ("floor_area" > 0);
ALTER TABLE "properties" ADD CONSTRAINT "properties_lot_area_check" CHECK ("lot_area" > 0);
ALTER TABLE "properties" ADD CONSTRAINT "properties_bedrooms_check" CHECK ("bedrooms" >= 0);
ALTER TABLE "properties" ADD CONSTRAINT "properties_bathrooms_check" CHECK ("bathrooms" >= 0);

-- Coordinates must be real places on Earth (DECIMAL(9,6) alone would allow up to 999.999999)
ALTER TABLE "properties" ADD CONSTRAINT "properties_latitude_check" CHECK ("latitude" BETWEEN -90 AND 90);
ALTER TABLE "properties" ADD CONSTRAINT "properties_longitude_check" CHECK ("longitude" BETWEEN -180 AND 180);

-- Photo order starts at 1 (unique per property via property_images_property_id_display_order_key)
ALTER TABLE "property_images" ADD CONSTRAINT "property_images_display_order_check" CHECK ("display_order" >= 1);

-- Strikes are worth 1 or 2 points and must expire after they're issued
ALTER TABLE "strikes" ADD CONSTRAINT "strikes_points_check" CHECK ("points" IN (1, 2));
ALTER TABLE "strikes" ADD CONSTRAINT "strikes_expires_at_check" CHECK ("expires_at" > "issued_at");

-- Booking rule: a viewing must be scheduled at least 3 hours after it was booked
ALTER TABLE "viewings" ADD CONSTRAINT "viewings_scheduled_at_check" CHECK ("scheduled_at" >= "created_at" + INTERVAL '3 hours');

-- OTP attempt counter can't go negative (the attempt limit itself is enforced in the service)
ALTER TABLE "email_verifications" ADD CONSTRAINT "email_verifications_attempts_check" CHECK ("attempts" >= 0);
