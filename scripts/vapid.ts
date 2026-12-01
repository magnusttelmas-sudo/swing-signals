import * as wp from "web-push";
const webpush: typeof import("web-push") = (wp as any).default ?? wp;
const k = webpush.generateVAPIDKeys();
console.log(`NEXT_PUBLIC_VAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}`);
