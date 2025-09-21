import { defineApp } from "convex/server";
import objectStorage from "../../src/component/convex.config";

const app = defineApp();
app.use(objectStorage);

export default app;
