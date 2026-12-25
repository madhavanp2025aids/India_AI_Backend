import crypto from "node:crypto";

export interface FriendsRoom {
  code: string;
  matchId: string;
  createdBy: string;
  memberIds: string[];
  createdAt: string;
}

export interface RoomStore {
  createRoom(matchId: string, userId: string): Promise<FriendsRoom>;
  joinRoom(matchId: string, code: string, userId: string): Promise<FriendsRoom | null>;
  getRoom(matchId: string, code: string): Promise<FriendsRoom | null>;
}

function generateJoinCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

export class InMemoryRoomStore implements RoomStore {
  private rooms = new Map<string, FriendsRoom>();

  private key(matchId: string, code: string): string {
    return `${matchId}:${code.trim().toUpperCase()}`;
  }

  async createRoom(matchId: string, userId: string): Promise<FriendsRoom> {
    let code = generateJoinCode();
    while (this.rooms.has(this.key(matchId, code))) {
      code = generateJoinCode();
    }
    const room: FriendsRoom = {
      code,
      matchId,
      createdBy: userId,
      memberIds: [userId],
      createdAt: new Date().toISOString(),
    };
    this.rooms.set(this.key(matchId, code), room);
    return { ...room, memberIds: [...room.memberIds] };
  }

  async joinRoom(
    matchId: string,
    code: string,
    userId: string
  ): Promise<FriendsRoom | null> {
    const room = this.rooms.get(this.key(matchId, code));
    if (!room) return null;
    if (!room.memberIds.includes(userId)) {
      room.memberIds.push(userId);
    }
    return { ...room, memberIds: [...room.memberIds] };
  }

  async getRoom(matchId: string, code: string): Promise<FriendsRoom | null> {
    const room = this.rooms.get(this.key(matchId, code));
    if (!room) return null;
    return { ...room, memberIds: [...room.memberIds] };
  }
}
