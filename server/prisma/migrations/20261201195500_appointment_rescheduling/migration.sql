-- AlterTable
ALTER TABLE "Appointment" ADD COLUMN     "proposedDate" TIMESTAMP(3),
ADD COLUMN     "proposedBy" TEXT;

-- CreateIndex
CREATE INDEX "Appointment_listingId_date_status_idx" ON "Appointment"("listingId", "date", "status");

-- CreateIndex
CREATE INDEX "Appointment_seekerId_listingId_status_idx" ON "Appointment"("seekerId", "listingId", "status");
