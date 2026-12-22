-- Adds the installation's kind. An iOS app that rings calls registers its PushKit (VoIP) token as
-- a second installation of the same (appId, deviceId), kind 'voip', delivered over APNs with
-- apns-push-type voip on the topic '<appId>.voip'. Every other installation is 'standard'.
ALTER TABLE devices ADD COLUMN kind TEXT NOT NULL DEFAULT 'standard'
    CHECK (kind = 'standard' OR (kind = 'voip' AND provider = 'apns'));

-- One installation per (app, device, kind): the VoIP one lives beside the standard one.
DROP INDEX devices_app_device;
CREATE UNIQUE INDEX devices_app_device ON devices (app_id, device_id, kind);
