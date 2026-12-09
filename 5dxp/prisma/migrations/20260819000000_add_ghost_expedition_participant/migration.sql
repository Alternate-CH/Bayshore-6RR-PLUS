-- CreateTable
-- VSORG (Ghost Expedition): per-car progress within one expedition event.
-- One row per (ghostExpeditionId, carId) pair.
CREATE TABLE "GhostExpeditionParticipant" (
    "dbId" SERIAL NOT NULL,
    "ghostExpeditionId" INTEGER NOT NULL,
    "carId" INTEGER NOT NULL,
    "sugorokuPoint" INTEGER NOT NULL DEFAULT 0,
    "score" INTEGER NOT NULL DEFAULT 0,
    "localScore" INTEGER NOT NULL DEFAULT 0,
    "consecutiveLosses" INTEGER NOT NULL DEFAULT 0,
    "rescuedSugorokuPoint" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "GhostExpeditionParticipant_pkey" PRIMARY KEY ("dbId")
);

-- CreateIndex
CREATE UNIQUE INDEX "GhostExpeditionParticipant_ghostExpeditionId_carId_key" ON "GhostExpeditionParticipant"("ghostExpeditionId", "carId");

-- AddForeignKey
ALTER TABLE "GhostExpeditionParticipant" ADD CONSTRAINT "GhostExpeditionParticipant_ghostExpeditionId_fkey" FOREIGN KEY ("ghostExpeditionId") REFERENCES "GhostExpeditionEvent"("ghostExpeditionId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GhostExpeditionParticipant" ADD CONSTRAINT "GhostExpeditionParticipant_carId_fkey" FOREIGN KEY ("carId") REFERENCES "Car"("carId") ON DELETE RESTRICT ON UPDATE CASCADE;
