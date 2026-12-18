import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { extractRequestMeta } from '../../../common/http/client-ip';
import { AuthTokenPayload, Papel } from '../../../../../../packages/shared/src/auth';
import { TenantRequiredGuard } from '../../../common/tenancy/tenant-required.guard';
import { CurrentUser } from '../../auth/presentation/decorators/current-user.decorator';
import { Roles } from '../../auth/presentation/decorators/roles.decorator';
import { AuthGatesGuard } from '../../auth/presentation/guards/auth-gates.guard';
import { JwtAuthGuard } from '../../auth/presentation/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/presentation/guards/roles.guard';
import { ConsentimentoRequestContext, ConsentimentosPacienteService } from '../application/consentimentos-paciente.service';
import {
  ConsentimentosPacienteQueryDto,
  PresignTermoConsentimentoDto,
  RegistrarConsentimentoPacienteDto,
} from '../application/dto/consentimento-paciente.dto';

// R2e — consentimentos do paciente por finalidade (imagem no prontuário, ensino, publicação científica).
// Só ENFERMEIRO (SUPER_ADMIN passa no RolesGuard, mas o serviço recusa). Nada é apagado: revogar/substituir só encerram.
@Controller('consentimentos-paciente')
@UseGuards(JwtAuthGuard, AuthGatesGuard, TenantRequiredGuard, RolesGuard)
@Roles(Papel.ENFERMEIRO)
export class ConsentimentosPacienteController {
  constructor(private readonly service: ConsentimentosPacienteService) {}

  @Get()
  listar(@Query() query: ConsentimentosPacienteQueryDto, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.listar(query, contexto(request, user));
  }

  @Post()
  registrar(@Body() dto: RegistrarConsentimentoPacienteDto, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.registrar(dto, contexto(request, user));
  }

  @Post(':id/revogar')
  revogar(@Param('id') id: string, @Query('clinicaId') clinicaId: string | undefined, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.revogar(id, clinicaId, contexto(request, user));
  }

  // Termo assinado: presign -> PUT direto no storage -> confirmar (cópia definitiva + hash conferido no servidor).
  @Post('termos')
  criarUploadTermo(@Body() dto: PresignTermoConsentimentoDto, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.criarUploadTermo(dto, contexto(request, user));
  }

  @Post('termos/:anexoId/confirmar')
  confirmarTermo(
    @Param('anexoId') anexoId: string,
    @Query('clinicaId') clinicaId: string | undefined,
    @CurrentUser() user: AuthTokenPayload,
    @Req() request: Request,
  ) {
    return this.service.confirmarUploadTermo(anexoId, clinicaId, contexto(request, user));
  }

  @Get('termos/:anexoId/url')
  urlTermo(@Param('anexoId') anexoId: string, @Query('clinicaId') clinicaId: string | undefined, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.urlTermo(anexoId, clinicaId, contexto(request, user));
  }
}

function contexto(request: Request, user: AuthTokenPayload): ConsentimentoRequestContext {
  return { user, ...extractRequestMeta(request) };
}
