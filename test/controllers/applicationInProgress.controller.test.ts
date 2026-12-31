import "reflect-metadata";

import { assert } from "chai";
import { Application } from "express";
import { StatusCodes } from "http-status-codes";
import request from "supertest";
import { anything, instance, mock, when } from "ts-mockito";
import { generateDissolutionGetResponse } from "../fixtures/dissolutionApi.fixtures";
import { TOKEN } from "../fixtures/session.fixtures";
import {
    generateViewApplicationStatusModel,
    generateViewApplicationStatusSignatory,
} from "../fixtures/viewApplicationStatus.fixtures";
import { createApp } from "./helpers/application.factory";
import HtmlAssertHelper from "./helpers/htmlAssert.helper";

import "app/controllers/applicationInProgress.controller";
import ViewApplicationStatusMapper from "app/mappers/view-application-status/viewApplicationStatus.mapper";
import ApplicationStatus from "app/models/dto/applicationStatus.enum";
import DissolutionStatus from "app/models/dto/dissolutionStatus.enum";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import OfficerType from "app/models/dto/officerType.enum";
import DissolutionSession from "app/models/session/dissolutionSession.model";
import { ViewApplicationStatus } from "app/models/view/viewApplicationStatus.model";
import { APPLICATION_STATUS_CHANGE_URI, PAYMENT_REVIEW_URI, APPLICATION_IN_PROGRESS_URI } from "app/paths";
import DissolutionService from "app/services/dissolution/dissolution.service";
import SessionService from "app/services/session/session.service";

import { generateDissolutionSession } from "test/fixtures/session.fixtures";
import mockCsrfMiddleware from "test/__mocks__/csrfProtectionMiddleware.mock";
import { buildTestUrl } from "test/controllers/helpers/paths.helper";

mockCsrfMiddleware.restore();

let session: SessionService;
let dissolutionService: DissolutionService;
let viewApplicationStatusMapper: ViewApplicationStatusMapper;

const COMPANY_NUMBER = "01777777";
const APPLICATION_REFERENCE_NUMBER = "OVFFTH";

let app: Application;

let dissolutionSession: DissolutionSession;
let dissolution: DissolutionGetResponse;
let viewApplicationStatus: ViewApplicationStatus;

beforeEach(() => {
    session = mock(SessionService);
    dissolutionService = mock(DissolutionService);
    viewApplicationStatusMapper = mock(ViewApplicationStatusMapper);

    dissolutionSession = generateDissolutionSession(COMPANY_NUMBER);
    dissolution = generateDissolutionGetResponse();
    viewApplicationStatus = generateViewApplicationStatusModel();

    when(session.getAccessToken(anything())).thenReturn(TOKEN);
    when(session.getDissolutionSession(anything())).thenReturn(dissolutionSession);
    when(dissolutionService.getDissolution(TOKEN, dissolutionSession)).thenResolve(dissolution);
    when(dissolutionService.getApplicationReference(dissolution)).thenReturn(APPLICATION_REFERENCE_NUMBER);
    when(viewApplicationStatusMapper.mapToViewModel(dissolutionSession, dissolution, true, anything())).thenReturn(
        viewApplicationStatus
    );

    app = createApp(container => {
        container.rebind(SessionService).toConstantValue(instance(session));
        container.rebind(DissolutionService).toConstantValue(instance(dissolutionService));
        container.rebind(ViewApplicationStatusMapper).toConstantValue(instance(viewApplicationStatusMapper));
    });
});

describe("ApplicationInProgressController", () => {
    describe("GET request", () => {
        it("should render the ApplicationInProgress page with director text when there are directors", async () => {
            dissolutionSession.officerType = OfficerType.DIRECTOR;
            dissolutionSession.isMultiDirector = true;

            const res = await request(app).get(buildTestUrl(APPLICATION_IN_PROGRESS_URI)).expect(StatusCodes.OK);

            const htmlAssertHelper: HtmlAssertHelper = new HtmlAssertHelper(res.text);

            assert.isTrue(htmlAssertHelper.hasText("h1", "Application in progress"));
            assert.isTrue(
                htmlAssertHelper.hasText(
                    "#status-banner-text",
                    "The director (or directors) must sign this application before it can be submitted"
                )
            );

            assert.isTrue(htmlAssertHelper.containsRawText(dissolution.company_number));
            assert.isTrue(htmlAssertHelper.containsRawText(dissolution.company_name));
            assert.isTrue(htmlAssertHelper.containsRawText(APPLICATION_REFERENCE_NUMBER));
            assert.isTrue(
                htmlAssertHelper.containsRawText(
                    "An application to strike off and dissolve (close) this company has been started."
                )
            );
            assert.isTrue(htmlAssertHelper.hasText("#whats-next", "What happens next"));
            assert.isTrue(
                htmlAssertHelper.containsRawText(
                    "The director (or directors) must sign this application. Once the application is signed, the person who started it can come back to this service, pay the £13 fee and submit it."
                )
            );
            assert.isTrue(htmlAssertHelper.hasText("#details-and-status", "Director details and status"));
            assert.isTrue(htmlAssertHelper.anyTagHasText("th", "Name"));
            assert.isTrue(htmlAssertHelper.anyTagHasText("th", "Email Address"));
            assert.isTrue(htmlAssertHelper.anyTagHasText("th", "Status"));
        });

        it("should render the ApplicationInProgress page with member text when company is LLP plc", async () => {
            dissolutionSession.officerType = OfficerType.MEMBER;
            dissolutionSession.isMultiDirector = false;

            const res = await request(app).get(buildTestUrl(APPLICATION_IN_PROGRESS_URI)).expect(StatusCodes.OK);

            const htmlAssertHelper: HtmlAssertHelper = new HtmlAssertHelper(res.text);

            assert.isTrue(
                htmlAssertHelper.hasText(
                    "#status-banner-text",
                    "The member (or members) must sign this application before it can be submitted"
                )
            );

            assert.isTrue(
                htmlAssertHelper.containsRawText(
                    "The member (or members) must sign this application. Once the application is signed, the person who started it can come back to this service, pay the £13 fee and submit it."
                )
            );

            assert.isTrue(
                htmlAssertHelper.containsRawText(
                    "An application to strike off and dissolve (close) this limited liability partnership (LLP) has been started."
                )
            );

            assert.isTrue(htmlAssertHelper.hasText("#details-and-status", "Member details and status"));
        });

        it("should redirect applicant to the Payment Review page if all the signatories have signed", async () => {
            dissolution.application_status = ApplicationStatus.PENDING_PAYMENT;

            await request(app)
                .get(buildTestUrl(APPLICATION_IN_PROGRESS_URI))
                .expect(StatusCodes.MOVED_TEMPORARILY)
                .expect("Location", PAYMENT_REVIEW_URI);
        });

        it("should redirect applicant to the Payment Review page for a submitted transaction model dissolution", async () => {
            dissolution.transaction_id = "123456-123456-123456";
            dissolution.dissolution_status = DissolutionStatus.SUBMITTED;
            dissolution.application_status = ApplicationStatus.PENDING_APPROVAL;

            await request(app)
                .get(buildTestUrl(APPLICATION_IN_PROGRESS_URI))
                .expect(StatusCodes.MOVED_TEMPORARILY)
                .expect("Location", PAYMENT_REVIEW_URI);
        });

        it("should not redirect to payment for a pending transaction model dissolution", async () => {
            dissolution.transaction_id = "123456-123456-123456";
            dissolution.dissolution_status = DissolutionStatus.PENDING;
            dissolution.application_status = ApplicationStatus.PENDING_PAYMENT;

            const res = await request(app).get(buildTestUrl(APPLICATION_IN_PROGRESS_URI));

            assert.equal(res.status, StatusCodes.OK);
        });

        describe("View Application Status", () => {
            it("should display each signatory on a separate row", async () => {
                viewApplicationStatus.signatories = [
                    generateViewApplicationStatusSignatory(),
                    generateViewApplicationStatusSignatory(),
                    generateViewApplicationStatusSignatory(),
                ];

                const res = await request(app).get(buildTestUrl(APPLICATION_IN_PROGRESS_URI)).expect(StatusCodes.OK);

                const htmlAssertHelper: HtmlAssertHelper = new HtmlAssertHelper(res.text);

                assert.isTrue(htmlAssertHelper.selectorExists("#name-0"));
                assert.isTrue(htmlAssertHelper.selectorExists("#name-1"));
                assert.isTrue(htmlAssertHelper.selectorExists("#name-2"));
                assert.isTrue(htmlAssertHelper.selectorDoesNotExist("#name-3"));
            });

            it("should display the signatory info correctly", async () => {
                viewApplicationStatus.signatories = [
                    { ...generateViewApplicationStatusSignatory(), name: "Jane Smith", email: "jane@mail.com" },
                    { ...generateViewApplicationStatusSignatory(), name: "John Doe", email: "john@mail.com" },
                    { ...generateViewApplicationStatusSignatory(), name: "Jane Doe", email: "janedoe@mail.com" },
                ];

                const res = await request(app).get(buildTestUrl(APPLICATION_IN_PROGRESS_URI)).expect(StatusCodes.OK);

                const htmlAssertHelper: HtmlAssertHelper = new HtmlAssertHelper(res.text);

                assert.isTrue(htmlAssertHelper.containsText("#name-0", "Jane Smith"));
                assert.isTrue(htmlAssertHelper.containsText("#name-0", "June 1980"));
                assert.isTrue(htmlAssertHelper.hasText("#email-0", "jane@mail.com"));

                assert.isTrue(htmlAssertHelper.containsText("#name-1", "John Doe"));
                assert.isTrue(htmlAssertHelper.containsText("#name-1", "June 1980"));
                assert.isTrue(htmlAssertHelper.hasText("#email-1", "john@mail.com"));

                assert.isTrue(htmlAssertHelper.containsText("#name-2", "Jane Doe"));
                assert.isTrue(htmlAssertHelper.containsText("#name-2", "June 1980"));
                assert.isTrue(htmlAssertHelper.hasText("#email-2", "janedoe@mail.com"));
            });

            it("should display the correct signed status for each signatory", async () => {
                viewApplicationStatus.signatories = [
                    { ...generateViewApplicationStatusSignatory(), hasApproved: true },
                    { ...generateViewApplicationStatusSignatory(), hasApproved: false, canSign: true },
                    { ...generateViewApplicationStatusSignatory(), hasApproved: false },
                ];

                const res = await request(app).get(buildTestUrl(APPLICATION_IN_PROGRESS_URI)).expect(StatusCodes.OK);

                const htmlAssertHelper: HtmlAssertHelper = new HtmlAssertHelper(res.text);

                assert.isTrue(htmlAssertHelper.hasText("#status-0 .govuk-tag", "Signed"));
                assert.isTrue(htmlAssertHelper.hasText("#status-1", "Sign application"));
                assert.isTrue(htmlAssertHelper.hasText("#status-2", "Not Signed"));
            });

            describe("change", () => {
                it("should display the change link beside each editable signatory", async () => {
                    viewApplicationStatus.showChangeColumn = true;
                    viewApplicationStatus.signatories = [
                        { ...generateViewApplicationStatusSignatory(), canChange: true, id: "abc123" },
                        { ...generateViewApplicationStatusSignatory(), canChange: false },
                    ];

                    const res = await request(app)
                        .get(buildTestUrl(APPLICATION_IN_PROGRESS_URI))
                        .expect(StatusCodes.OK);

                    const htmlAssertHelper: HtmlAssertHelper = new HtmlAssertHelper(res.text);

                    assert.isTrue(htmlAssertHelper.selectorExists("#change-email-0"));
                    assert.equal(
                        htmlAssertHelper.getAttributeValue("#change-email-0", "href"),
                        APPLICATION_STATUS_CHANGE_URI
                    );
                    assert.isTrue(htmlAssertHelper.selectorDoesNotExist("#change-email-1"));
                });
            });
        });
    });
});
