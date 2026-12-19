import React from 'react';

// Legacy ElevenLabs/LiveKit realtime voice is retired on Web.
// Composer voice dictation uses Volcengine SeedASR independently.
export const RealtimeProvider = ({ children }: { children: React.ReactNode }) => {
    return <>{children}</>;
};
