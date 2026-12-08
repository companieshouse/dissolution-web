import { StatusCodes } from "http-status-codes";
import { inject } from "inversify";
import { controller, httpGet, httpPost, requestBody } from "inversify-express-utils";
import { RedirectResult } from "inversify-express-utils/lib/results";

import PaymentJourneyBaseController from "app/controllers/PaymentJourneyBase.controller";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import PaymentType from "app/models/dto/paymentType.enum";
import HowDoYouWantToPayFormModel from "app/models/form/howDoYouWantToPay.model";
import Optional from "app/models/optional";
import DissolutionSession from "app/models/session/dissolutionSession.model";
import ValidationErrors from "app/models/view/validationErrors.model";
import { HOW_DO_YOU_WANT_TO_PAY_URI, PAY_BY_ACCOUNT_URI } from "app/paths";
import { howDoYouWantToPaySchema } from "app/schemas/howDoYouWantToPay.schema";
import DissolutionService from "app/services/dissolution/dissolution.service";
import PaymentJourneyService from "app/services/payment/paymentJourney.service";
import JourneyPathService from "app/services/session/journeyPath.service";
import SessionService from "app/services/session/session.service";
import TYPES from "app/types";
import FormValidator from "app/utils/formValidator.util";

interface ViewModel {
    data?: Optional<HowDoYouWantToPayFormModel>;
    errors?: Optional<ValidationErrors>;
}

@controller(HOW_DO_YOU_WANT_TO_PAY_URI, TYPES.JourneyIdAuthMiddleware)
export class HowDoYouWantToPayController extends PaymentJourneyBaseController {
    public constructor(
        @inject(FormValidator) private readonly validator: FormValidator,
        @inject(SessionService) sessionService: SessionService,
        @inject(DissolutionService) dissolutionService: DissolutionService,
        @inject(PaymentJourneyService) paymentJourneyService: PaymentJourneyService,
        @inject(TYPES.CHS_URL) CHS_URL: string,
        @inject(JourneyPathService) journeyPathService: JourneyPathService
    ) {
        super(sessionService, dissolutionService, paymentJourneyService, CHS_URL, journeyPathService);
    }

    @httpGet("")
    public async get(): Promise<string | RedirectResult> {
        const dissolutionSession: DissolutionSession = this.getDissolutionSession();
        const dissolution: DissolutionGetResponse = await this.getDissolution();

        const alreadyPaidRedirect: Optional<RedirectResult> = await this.getAlreadyPaidRedirect(dissolution);
        if (alreadyPaidRedirect) {
            return alreadyPaidRedirect;
        }

        return this.renderView(dissolutionSession.howDoYouWantToPayForm);
    }

    @httpPost("")
    public async post(@requestBody() body: HowDoYouWantToPayFormModel): Promise<string | RedirectResult> {
        const dissolutionSession: DissolutionSession = this.getDissolutionSession();
        const dissolution: DissolutionGetResponse = await this.getDissolution();

        const alreadyPaidRedirect: Optional<RedirectResult> = await this.getAlreadyPaidRedirect(dissolution);
        if (alreadyPaidRedirect) {
            return alreadyPaidRedirect;
        }

        const errors: Optional<ValidationErrors> = this.validator.validate(body, howDoYouWantToPaySchema);
        if (errors) {
            return this.renderView(body, errors);
        }

        const updatedSession = { ...dissolutionSession, howDoYouWantToPayForm: body };

        if (body.paymentType === PaymentType.ACCOUNT) {
            this.sessionService.setDissolutionSession(this.httpContext.request, {
                ...updatedSession,
                paymentType: PaymentType.ACCOUNT,
            });
            return this.redirect(this.journeyPath(PAY_BY_ACCOUNT_URI));
        }

        return this.redirect(await this.startCardPayment(dissolution, updatedSession));
    }

    private async renderView(
        data?: Optional<HowDoYouWantToPayFormModel>,
        errors?: Optional<ValidationErrors>
    ): Promise<string> {
        const viewModel: ViewModel = { data, errors };

        return super.render("how-do-you-want-to-pay", viewModel, errors ? StatusCodes.BAD_REQUEST : StatusCodes.OK);
    }
}
