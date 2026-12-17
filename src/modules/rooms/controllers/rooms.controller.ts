import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { CreateRoomBody, RoomParams, UpdateRoomBody } from "../dtos/rooms.dto.js";
import type { RoomsService } from "../services/rooms.service.js";

/** /api/v1/rooms. HTTP only. */
export class RoomsController extends BaseController {
  constructor(private readonly rooms: RoomsService) {
    super();
  }

  catalog(_req: Request, res: Response): void {
    this.ok(res, this.rooms.catalog());
  }

  async list(req: Request, res: Response): Promise<void> {
    const { hid } = req.validated?.query as { hid: string };
    this.ok(res, await this.rooms.list(AuthContext.of(req), hid));
  }

  async get(req: Request, res: Response): Promise<void> {
    const { hid } = req.validated?.query as { hid: string };
    const { id } = req.validated?.params as RoomParams;
    this.ok(res, await this.rooms.get(AuthContext.of(req), hid, id));
  }

  async create(req: Request, res: Response): Promise<void> {
    const { hid, ...input } = req.body as CreateRoomBody;
    this.created(res, await this.rooms.create(AuthContext.of(req), hid, input));
  }

  async update(req: Request, res: Response): Promise<void> {
    const { hid, ...input } = req.body as UpdateRoomBody;
    const { id } = req.validated?.params as RoomParams;
    this.ok(res, await this.rooms.update(AuthContext.of(req), hid, id, input));
  }

  async remove(req: Request, res: Response): Promise<void> {
    const { hid } = req.validated?.query as { hid: string };
    const { id } = req.validated?.params as RoomParams;
    this.ok(res, await this.rooms.remove(AuthContext.of(req), hid, id));
  }
}
