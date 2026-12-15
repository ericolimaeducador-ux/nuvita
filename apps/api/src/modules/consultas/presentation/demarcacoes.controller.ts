import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { extractRequestMeta } from '../../../common/http/client-ip';
import { AuthTokenPayload, Papel } from '../../../../../../packages/shared/src/auth';
import { TenantRequiredGuard } from '../../../common/tenancy/tenant-required.guard';
import { CurrentUser } from '../../auth/presentation/decorators/current-user.decorator';
import { Roles } from '../../auth/presentation/decorators/roles.decorator';
import { AuthGatesGuard } from '../../auth/presentation/guards/auth-gates.guard';
import { JwtAuthGuard } from '../../auth/presentation/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/presentation/guards/roles.guard';
import { DemarcacaoRequestContext, DemarcacoesService } from '../application/demarcacoes.service';
import {
  AssinarDemarcacaoDto,
  CreateAdendoDemarcacaoDto,
  CreateDemarcacaoDto,
  PresignAnexoDemarcacaoDto,
  UpdateDemarcacaoDto,
} from '../application/dto/demarcacao.dto';
import { PacienteQueryDto } from '../application/dto/lesao.dto';

// Demarcação pré-operatória (etapa 5d): conteúdo clínico SÓ do ENFERMEIRO (ler: qualquer enfermeiro da clínica; escrever:
// só o autor — regra no serviço). SUPER_ADMIN passa no RolesGuard, mas o serviço recusa. Não há rota de exclusão.
@Controller('demarcacoes')
@UseGuards(JwtAuthGuard, AuthGatesGuard, TenantRequiredGuard, RolesGuard)
@Roles(Papel.ENFERMEIRO)
export class DemarcacoesController {
  constructor(private readonly service: DemarcacoesService) {}

  @Post()
  criar(@Body() dto: CreateDemarcacaoDto, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.criar(dto, contexto(request, user));
  }

  @Get()
  listar(@Query() query: PacienteQueryDto, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.listarPorPaciente(query, contexto(request, user));
  }

  @Get(':id')
  obter(@Param('id') id: string, @Query('clinicaId') clinicaId: string | undefined, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.obter(id, clinicaId, contexto(request, user));
  }

  @Patch(':id')
  atualizar(@Param('id') id: string, @Body() dto: UpdateDemarcacaoDto, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.atualizarRascunho(id, dto, contexto(request, user));
  }

  @Post(':id/assinar')
  assinar(
    @Param('id') id: string,
    @Body() dto: AssinarDemarcacaoDto,
    @Query('clinicaId') clinicaId: string | undefined,
    @CurrentUser() user: AuthTokenPayload,
    @Req() request: Request,
  ) {
    return this.service.assinar(id, dto, clinicaId, contexto(request, user));
  }

  // R2b: regrava a auditoria da assinatura pendente (idempotente; sem conteúdo clínico).
  @Post(':id/auditoria-assinatura')
  regravarAuditoria(
    @Param('id') id: string,
    @Query('clinicaId') clinicaId: string | undefined,
    @CurrentUser() user: AuthTokenPayload,
    @Req() request: Request,
  ) {
    return this.service.regravarAuditoriaAssinatura(id, clinicaId, contexto(request, user));
  }

  @Post(':id/adendos')
  adendo(
    @Param('id') id: string,
    @Body() dto: CreateAdendoDemarcacaoDto,
    @Query('clinicaId') clinicaId: string | undefined,
    @CurrentUser() user: AuthTokenPayload,
    @Req() request: Request,
  ) {
    return this.service.criarAdendo(id, dto, clinicaId, contexto(request, user));
  }

  // Fotos dos locais (JPG/PNG, consentimento de imagem vigente). Regras de autor/rascunho e de leitura no serviço.
  @Post(':id/anexos/presign-upload')
  criarUploadAnexo(
    @Param('id') id: string,
    @Body() dto: PresignAnexoDemarcacaoDto,
    @Query('clinicaId') clinicaId: string | undefined,
    @CurrentUser() user: AuthTokenPayload,
    @Req() request: Request,
  ) {
    return this.service.criarUploadAnexo(id, dto, clinicaId, contexto(request, user));
  }

  @Post(':id/anexos/:anexoId/confirmar-upload')
  confirmarUploadAnexo(
    @Param('id') id: string,
    @Param('anexoId') anexoId: string,
    @Query('clinicaId') clinicaId: string | undefined,
    @CurrentUser() user: AuthTokenPayload,
    @Req() request: Request,
  ) {
    return this.service.confirmarUploadAnexo(id, anexoId, clinicaId, contexto(request, user));
  }

  @Get(':id/anexos')
  listarAnexos(@Param('id') id: string, @Query('clinicaId') clinicaId: string | undefined, @CurrentUser() user: AuthTokenPayload, @Req() request: Request) {
    return this.service.listarAnexos(id, clinicaId, contexto(request, user));
  }

  @Get(':id/anexos/:anexoId/access-url')
  urlAcessoAnexo(
    @Param('id') id: string,
    @Param('anexoId') anexoId: string,
    @Query('clinicaId') clinicaId: string | undefined,
    @CurrentUser() user: AuthTokenPayload,
    @Req() request: Request,
  ) {
    return this.service.urlAcessoAnexo(id, anexoId, clinicaId, contexto(request, user));
  }
}

function contexto(request: Request, user: AuthTokenPayload): DemarcacaoRequestContext {
  return { ...extractRequestMeta(request), user };
}
