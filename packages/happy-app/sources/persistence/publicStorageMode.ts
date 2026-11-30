// A public viewer is a separate document. It never hydrates the owner's store.
let publicDocument = false;
export const isPublicStorage = () => publicDocument;
export function markPublicStorage() { publicDocument = true; }
