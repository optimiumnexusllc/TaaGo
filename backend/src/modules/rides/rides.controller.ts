import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser, Public, Roles } from '../../common/auth';
import { UserRole } from '../../database/entities';
import { BidDto, CompleteDto, CreateRideDto, MessageDto, ProofDto, QuoteDto, RaiseDto, RateDto, ReasonDto, SosDto, StartDto, TipDto, RetryPaymentDto } from './rides.dto';
import { RidesService } from './rides.service';

@ApiTags('rides')
@ApiBearerAuth()
@Controller('rides')
export class RidesController {
  constructor(private readonly rides: RidesService) {}

  // ---- passager
  @Post('quote') quote(@CurrentUser() u: AuthUser, @Body() dto: QuoteDto) {
    return this.rides.quote(u, dto);
  }
  @Post() create(@CurrentUser() u: AuthUser, @Body() dto: CreateRideDto) {
    return this.rides.create(u, dto);
  }
  /** Voitures libres autour du passager et délai par catégorie, avant la commande */
  /** Ma fiabilité (« Top ! Peu d'annulations ») : effet sur la vitesse de recherche */
  @Roles(UserRole.PASSENGER) @Get('reliability') reliability(@CurrentUser() u: AuthUser) {
    return this.rides.reliability(u.sub);
  }
  @Roles(UserRole.PASSENGER) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('nearby') nearby(@CurrentUser() u: AuthUser, @Query('lat') lat: string, @Query('lng') lng: string, @Query('service') service?: string) {
    return this.rides.nearbyCars(u, Number(lat), Number(lng), service ?? 'ride');
  }
  @Get('current') current(@CurrentUser() u: AuthUser) {
    return this.rides.current(u);
  }
  @Get('history') history(@CurrentUser() u: AuthUser, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.rides.history(u, Number(limit) || 20, Number(offset) || 0);
  }
  @Get('scheduled') scheduled(@CurrentUser() u: AuthUser) {
    return this.rides.scheduled(u);
  }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rides.view(id, u);
  }
  @Post(':id/cancel') cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    return u.driverId ? this.rides.cancelByDriver(u, id, dto.reason) : this.rides.cancelByPassenger(u, id, dto.reason);
  }
  @Post(':id/retry') retry(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rides.retrySearch(u, id);
  }
  @Post(':id/rate') rate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RateDto) {
    return u.driverId ? this.rides.ratePassenger(u, id, dto.rating) : this.rides.rateDriver(u, id, dto.rating, dto.comment);
  }
  @Post(':id/sos') sos(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SosDto) {
    return this.rides.sosAlert(u, id, dto.lat, dto.lng);
  }

  @Get(':id/bids') bids(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rides.listBids(u, id);
  }
  @Post(':id/bids/:bidId/accept') acceptBid(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('bidId', ParseUUIDPipe) bidId: string) {
    return this.rides.acceptBid(u, id, bidId);
  }
  @Post(':id/raise') raise(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RaiseDto) {
    return this.rides.raiseOffer(u, id, dto.offeredFare);
  }
  /** Paiement de la course échoué ou refusé : nouvelle demande, éventuellement avec un autre portefeuille */
  @Post(':id/pay') pay(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RetryPaymentDto) {
    return this.rides.retryPayment(u, id, dto.method);
  }
  @Post(':id/tip') tip(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TipDto) {
    return this.rides.tip(u, id, dto.amount, dto.method);
  }
  @Get(':id/messages') messages(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rides.listMessages(u, id);
  }
  @Post(':id/messages') send(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MessageDto) {
    return this.rides.sendMessage(u, id, dto.text);
  }
  @Post(':id/safety-ok') safetyOk(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rides.safetyOk(u, id);
  }

  // ---- chauffeur
  @Roles(UserRole.DRIVER) @Post(':id/bid') bid(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BidDto) {
    return this.rides.placeBid(u, id, dto.amount);
  }
  @Roles(UserRole.DRIVER) @Post(':id/bid/withdraw') withdraw(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rides.withdrawBid(u, id);
  }
  @Roles(UserRole.DRIVER) @Post(':id/accept') accept(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rides.accept(u, id);
  }
  /** Photo preuve : chargement (stage=pickup) ou livraison (stage=dropoff), multipart « file » */
  @Roles(UserRole.DRIVER) @Post(':id/proof') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } }))
  proof(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProofDto, @UploadedFile() file: Express.Multer.File) {
    return this.rides.addProof(u, id, dto.stage, file);
  }
  @Roles(UserRole.DRIVER) @Post(':id/no-show') noShow(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rides.noShow(u, id);
  }
  @Roles(UserRole.DRIVER) @Post(':id/decline') decline(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rides.decline(u, id);
  }
  @Roles(UserRole.DRIVER) @Post(':id/arrived') arrived(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rides.arrived(u, id);
  }
  @Roles(UserRole.DRIVER) @Post(':id/start') start(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StartDto) {
    return this.rides.start(u, id, dto.pin);
  }
  @Roles(UserRole.DRIVER) @Post(':id/complete') complete(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CompleteDto) {
    return this.rides.complete(u, id, dto.deliveryCode, dto.codCash);
  }
  @Roles(UserRole.DRIVER) @Post(':id/collect-cash') collectCash(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rides.collectCash(u, id);
  }
}

@ApiTags('public')
@Controller('public/track')
export class TrackController {
  constructor(private readonly rides: RidesService) {}
  @Public() @Get(':token') track(@Param('token') token: string) {
    return this.rides.publicTrack(token);
  }
}
