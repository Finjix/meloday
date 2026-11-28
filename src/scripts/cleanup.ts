import { cleanupTransientData } from "@/server/cleanup";

console.log(JSON.stringify(await cleanupTransientData()));
