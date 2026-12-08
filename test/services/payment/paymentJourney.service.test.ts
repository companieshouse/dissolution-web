import ApplicationLogger from "@companieshouse/structured-logging-node/lib/ApplicationLogger";
import { assert } from "chai";
import { anything, instance, mock, verify, when } from "ts-mockito";

import ApplicationStatus from "app/models/dto/applicationStatus.enum";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import DissolutionService from "app/services/dissolution/dissolution.service";
import PaymentService from "app/services/payment/payment.service";
import PaymentJourneyService from "app/services/payment/paymentJourney.service";
import TransactionService from "app/services/transaction/transaction.service";

import { generateDissolutionGetResponse } from "test/fixtures/dissolutionApi.fixtures";
import { TOKEN } from "test/fixtures/session.fixtures";

describe("PaymentJourneyService", () => {
    const TRANSACTION_ID = "tx-123";

    let dissolutionService: DissolutionService;
    let paymentService: PaymentService;
    let transactionService: TransactionService;
    let service: PaymentJourneyService;

    let dissolution: DissolutionGetResponse;

    beforeEach(() => {
        dissolutionService = mock(DissolutionService);
        paymentService = mock(PaymentService);
        transactionService = mock(TransactionService);
        service = new PaymentJourneyService(
            instance(dissolutionService),
            instance(paymentService),
            instance(transactionService),
            instance(mock(ApplicationLogger))
        );

        dissolution = generateDissolutionGetResponse();
    });

    describe("isAlreadyPaid", () => {
        it("should use the application status for a legacy dissolution", async () => {
            dissolution.application_status = ApplicationStatus.PAID;

            assert.isTrue(await service.isAlreadyPaid(TOKEN, dissolution));
            verify(transactionService.isTransactionPaid(anything(), anything())).never();
        });

        it("should use the transaction status for a transaction model dissolution", async () => {
            dissolution.transaction_id = TRANSACTION_ID;
            dissolution.application_status = ApplicationStatus.PAID;
            when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(false);

            assert.isFalse(await service.isAlreadyPaid(TOKEN, dissolution));
            verify(transactionService.closeTransaction(anything(), anything())).never();
        });
    });
});
