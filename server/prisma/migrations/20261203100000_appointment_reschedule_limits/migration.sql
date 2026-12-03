-- AlterTable
ALTER TABLE "Appointment" ADD COLUMN     "ownerRescheduleCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "seekerRescheduleCount" INTEGER NOT NULL DEFAULT 0;
