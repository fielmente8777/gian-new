import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { HomeLayoutController } from "../controllers/home-layout.controller.js";
import { HomeLayoutBodyDto, HomeLayoutQueryDto, homeLayoutSchema } from "../dtos/home-layout.dto.js";

const READ_ERRORS = { 403: "PROPERTY_ACCESS_DENIED" };
const WRITE_ERRORS = { 400: "HOME_LAYOUT_INVALID", 403: "HOME_LAYOUT_OWNER_ONLY / PROPERTY_ACCESS_DENIED" };

/** /api/v1/home-layout: which blocks the dashboard's home page shows, per property. */
export class HomeLayoutRoutes extends BaseRoutes {
  constructor(c: HomeLayoutController, auth: AuthenticateMiddleware) {
    super("/home-layout", { tag: "Home layout" });
    const signedIn = auth.require();

    this.get(
      "/",
      {
        summary: "The home page blocks of one property",
        description:
          "Every block in the order shown, with visible true/false, and the block whose numbers sit at the top " +
          "(headline). saved=false: nothing chosen yet; the dashboard then puts connected apps first.",
        query: HomeLayoutQueryDto,
        response: { schema: homeLayoutSchema },
        errors: READ_ERRORS,
      },
      signedIn,
      c.get,
    );
    this.put(
      "/",
      {
        summary: "Choose the home page blocks of one property",
        description: "Owner or account admin only. Keep at least one block visible.",
        body: HomeLayoutBodyDto,
        response: { schema: homeLayoutSchema },
        errors: WRITE_ERRORS,
      },
      signedIn,
      c.save,
    );
    this.delete(
      "/",
      {
        summary: "Back to automatic",
        description: "Removes the saved choice; the dashboard orders the blocks by what is connected again.",
        query: HomeLayoutQueryDto,
        response: { schema: homeLayoutSchema },
        errors: WRITE_ERRORS,
      },
      signedIn,
      c.reset,
    );
  }
}
