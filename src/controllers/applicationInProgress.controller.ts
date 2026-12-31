import { inject } from "inversify";
import { controller, httpGet } from "inversify-express-utils";
import { RedirectResult } from "inversify-express-utils/lib/results";
import ViewApplicationStatusMapper from "app/mappers/view-application-status/viewApplicationStatus.mapper";
import ApplicationStatus from "app/models/dto/applicationStatus.enum";
import DissolutionStatus from "app/models/dto/dissolutionStatus.enum";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import OfficerType from "app/models/dto/officerType.enum";
import Optional from "app/models/optional";
import DissolutionSession from "app/models/session/dissolutionSession.model";
import { ViewApplicationStatus } from "app/models/view/viewApplicationStatus.model";
import { PAYMENT_REVIEW_URI, APPLICATION_IN_PROGRESS_URI } from "app/paths";
import DissolutionService from "app/services/dissolution/dissolution.service";
import SessionService from "app/services/session/session.service";
import TYPES from "app/types";
import JourneyPathService from "app/services/session/journeyPath.service";
import JourneyBaseController from "app/controllers/JourneyBase.controller";

interface ViewModel {
    dissolutionSession: DissolutionSession;
    officerType: OfficerType;
    viewApplicationStatus: ViewApplicationStatus;
    companyName: string;
    companyNumber: string;
    applicationReferenceNumber: string;
    LLDS01_AND_DS01_FEE: string;
}

@controller(APPLICATION_IN_PROGRESS_URI, TYPES.JourneyIdAuthMiddleware)
export class ApplicationInProgressController extends JourneyBaseController {
    public constructor(
        @inject(SessionService) private readonly session: SessionService,
        @inject(DissolutionService) private readonly dissolutionService: DissolutionService,
        @inject(ViewApplicationStatusMapper) private readonly viewApplicationStatusMapper: ViewApplicationStatusMapper,
        @inject(JourneyPathService) readonly journeyPathService: JourneyPathService,
        @inject(TYPES.LLDS01_AND_DS01_FEE) private readonly fee: string
    ) {
        super(journeyPathService);
    }

    @httpGet("")
    public async get(): Promise<RedirectResult | string> {
        const token: string = this.session.getAccessToken(this.httpContext.request);
        const dissolutionSession: DissolutionSession = this.session.getDissolutionSession(this.httpContext.request)!;

        const dissolution: Optional<DissolutionGetResponse> = await this.dissolutionService.getDissolution(
            token,
            dissolutionSession
        );

        if (this.isPendingPayment(dissolution)) {
            return this.redirect(this.journeyPath(PAYMENT_REVIEW_URI));
        }

        return this.renderView(dissolutionSession.officerType!, dissolution!);
    }

    private isPendingPayment(dissolution: Optional<DissolutionGetResponse>): boolean {
        if (dissolution?.transaction_id) {
            return dissolution.dissolution_status === DissolutionStatus.SUBMITTED;
        }

        return dissolution?.application_status === ApplicationStatus.PENDING_PAYMENT;
    }

    private async renderView(officerType: OfficerType, dissolution: DissolutionGetResponse): Promise<string> {
        const dissolutionSession: DissolutionSession = this.session.getDissolutionSession(this.httpContext.request)!;

        const viewModel: ViewModel = {
            dissolutionSession,
            officerType,
            viewApplicationStatus: this.viewApplicationStatusMapper.mapToViewModel(
                dissolutionSession,
                dissolution,
                true,
                this.session.getUserEmail(this.httpContext.request)
            ),
            companyName: dissolution.company_name,
            companyNumber: dissolution.company_number,
            applicationReferenceNumber: this.dissolutionService.getApplicationReference(dissolution),
            LLDS01_AND_DS01_FEE: this.fee,
        };

        return super.render("application-in-progress", viewModel);
    }
}
