-- Sticky admission binding survives encrypted metadata rewrites and root deletion.
-- No foreign key: a deleted root must fail closed, never silently unbind members.
ALTER TABLE "Session" ADD COLUMN "conversationWriteRootSessionId" TEXT;
