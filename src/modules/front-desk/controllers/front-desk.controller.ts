import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { AddBlockBody, BookingParams, ChangeStayBody, FrontDeskQuery, MoveBlockBody, MoveStayBody, RemoveBlockBody } from "../dtos/front-desk.dto.js";
import type { FrontDeskService } from "../services/front-desk.service.js";

/** /api/v1/front-desk. HTTP only. */
export class FrontDeskController extends BaseController {
  constructor(private readonly desk: FrontDeskService) {
    super();
  }

  async view(req: Request, res: Response): Promise<void> {
    const { hid, from } = req.validated?.query as FrontDeskQuery;
    this.ok(res, await this.desk.view(AuthContext.of(req), hid, from));
  }

  async addBlock(req: Request, res: Response): Promise<void> {
    const { hid, roomNumber, first, last, reason } = req.body as AddBlockBody;
    this.created(res, await this.desk.addBlock(AuthContext.of(req), hid, roomNumber, first, last, reason));
  }

  async moveBlock(req: Request, res: Response): Promise<void> {
    const { hid, block, toRoom, first } = req.body as MoveBlockBody;
    this.ok(res, await this.desk.moveBlock(AuthContext.of(req), hid, block, toRoom, first));
  }

  async removeBlock(req: Request, res: Response): Promise<void> {
    const { hid, block } = req.body as RemoveBlockBody;
    await this.desk.removeBlock(AuthContext.of(req), hid, block);
    this.noContent(res);
  }

  async changeStay(req: Request, res: Response): Promise<void> {
    const { bookingId } = req.validated?.params as BookingParams;
    const { hid, checkIn, checkOut, fromRoom, toRoom } = req.body as ChangeStayBody;
    this.ok(res, await this.desk.changeStay(AuthContext.of(req), hid, bookingId, { checkIn, checkOut, fromRoom, toRoom }));
  }

  async moveStay(req: Request, res: Response): Promise<void> {
    const { bookingId } = req.validated?.params as BookingParams;
    const { hid, fromRoom, toRoom } = req.body as MoveStayBody;
    this.ok(res, await this.desk.moveStay(AuthContext.of(req), hid, bookingId, fromRoom, toRoom));
  }
}
