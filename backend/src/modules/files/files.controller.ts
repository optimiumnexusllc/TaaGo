import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { InjectRepository } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { Repository } from 'typeorm';
import { AuthUser, CurrentUser, Public, Roles } from '../../common/auth';
import { Driver, DriverDocument, DriverStatus, UserRole } from '../../database/entities';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { FilesService } from './files.service';

const TYPES = ['id_card', 'driving_license', 'vehicle_registration', 'insurance', 'vtc_permit', 'photo', 'other'];

@ApiTags('files')
@Controller()
export class FilesController {
  constructor(
    private readonly files: FilesService,
    @InjectRepository(Driver) private readonly drivers: Repository<Driver>,
    private readonly rt: RealtimeGateway,
  ) {}

  /** Envoi d'un document par le chauffeur (multipart : champ `file` + `type`) */
  @ApiBearerAuth()
  @Roles(UserRole.DRIVER)
  @Post('driver/documents/upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } }))
  async upload(@CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File, @Body('type') type: string) {
    if (!u.driverId) throw new ForbiddenException();
    if (!file) throw new BadRequestException('Fichier manquant');
    if (!TYPES.includes(type)) throw new BadRequestException('Type de document inconnu');
    const name = await this.files.save(file.buffer, file.mimetype);
    const driver = await this.drivers.findOneByOrFail({ id: u.driverId });
    const doc: DriverDocument = { type: type as DriverDocument['type'], url: `file:${name}`, status: 'pending' };
    driver.documents = [...driver.documents.filter((d) => d.type !== type), doc];
    if (driver.status === DriverStatus.REJECTED) driver.status = DriverStatus.PENDING;
    await this.drivers.save(driver);
    this.rt.toAdmins(driver.tenantId, 'driver:documents', { driverId: driver.id });
    return { type, status: 'pending' };
  }

  @Public()
  @Get('files/:name')
  async serve(@Param('name') name: string, @Query('exp') exp: string, @Query('sig') sig: string, @Res() res: Response) {
    if (!this.files.verify(name, exp, sig)) throw new ForbiddenException('Lien expiré');
    const ext = name.split('.').pop()!;
    const type =
      ({ jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', webm: 'audio/webm', wav: 'audio/wav', '3gp': 'audio/3gpp', amr: 'audio/amr' } as Record<string, string>)[ext] ??
      'application/octet-stream';
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type(type).send(await this.files.read(name));
  }
}
