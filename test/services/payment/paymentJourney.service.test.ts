import ApplicationLogger from "@companieshouse/structured-logging-node/lib/ApplicationLogger";
import { assert } from "chai";
import { Request } from "express";
import { anything, instance, mock, verify, when } from "ts-mockito";

import ApplicationStatus from "app/models/dto/applicationStatus.enum";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import PaymentMethod from "app/models/dto/paymentMethod.enum";
import DissolutionSession from "app/models/session/dissolutionSession.model";
import DissolutionService from "app/services/dissolution/dissolution.service";
import PaymentService from "app/services/payment/payment.service";
import PaymentJourneyService from "app/services/payment/paymentJourney.service";
import SessionService from "app/services/session/session.service";
import TransactionService from "app/services/transaction/transaction.service";

import { generateDissolutionGetResponse } from "test/fixtures/dissolutionApi.fixtures";
import { generateDissolutionSession, TOKEN } from "test/fixtures/session.fixtures";

describe("PaymentJourneyService", () => {
    const TRANSACTION_ID = "tx-123";
    const ACCOUNT_NUMBER = "1234567890";

    const req = {} as Request;

    let sessionService: SessionService;
    let dissolutionService: DissolutionService;
    let paymentService: PaymentService;
    let transactionService: TransactionService;
    let service: PaymentJourneyService;

    let dissolution: DissolutionGetResponse;
    let dissolutionSession: DissolutionSession;

    beforeEach(() => {
        sessionService = mock(SessionService);
        when(sessionService.getAccessToken(req)).thenReturn(TOKEN);
        dissolutionService = mock(DissolutionService);
        paymentService = mock(PaymentService);
        transactionService = mock(TransactionService);
        service = new PaymentJourneyService(
            instance(sessionService),
            instance(dissolutionService),
            instance(paymentService),
            instance(transactionService),
            instance(mock(ApplicationLogger))
        );

        dissolution = generateDissolutionGetResponse();
        dissolutionSession = generateDissolutionSession();
    });

    describe("payByAccount", () => {
        it("should use the legacy payment endpoint for a legacy dissolution", async () => {
            await service.payByAccount(req, dissolution, dissolutionSession, ACCOUNT_NUMBER);

            verify(dissolutionService.addPayByAccountPaymentData(dissolutionSession, ACCOUNT_NUMBER)).once();
            verify(transactionService.closeTransaction(anything(), anything())).never();
        });

        it("should record the account payment then close a closed pending payment transaction", async () => {
            dissolution.transaction_id = TRANSACTION_ID;
            when(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).thenResolve(undefined);

            await service.payByAccount(req, dissolution, dissolutionSession, ACCOUNT_NUMBER);

            verify(
                dissolutionService.addTransactionPayByAccountPaymentData(
                    req,
                    dissolution.company_number,
                    TRANSACTION_ID,
                    ACCOUNT_NUMBER
                )
            ).calledBefore(transactionService.closeTransaction(TOKEN, TRANSACTION_ID));
            verify(dissolutionService.addPayByAccountPaymentData(anything(), anything())).never();
        });

        it("should reject if the transaction still requires payment after closing", async () => {
            dissolution.transaction_id = TRANSACTION_ID;
            when(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).thenResolve("http://payments-api");

            try {
                await service.payByAccount(req, dissolution, dissolutionSession, ACCOUNT_NUMBER);
                assert.fail();
            } catch (err: any) {
                assert.include(err.message, "still requires payment");
            }
        });
    });

    describe("isAlreadyPaid", () => {
        it("should use the application status for a legacy dissolution", async () => {
            dissolution.application_status = ApplicationStatus.PAID;

            assert.isTrue(await service.isAlreadyPaid(req, dissolution));
            verify(transactionService.isTransactionPaid(anything(), anything())).never();
        });

        it("should use the transaction status for a transaction model dissolution", async () => {
            dissolution.transaction_id = TRANSACTION_ID;
            dissolution.application_status = ApplicationStatus.PAID;
            when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(false);

            assert.isFalse(await service.isAlreadyPaid(req, dissolution));
            verify(transactionService.closeTransaction(anything(), anything())).never();
        });

        it("should close the transaction to complete an account payment if it was recorded but not closed", async () => {
            dissolution.transaction_id = TRANSACTION_ID;
            dissolution.payment_method = PaymentMethod.ACCOUNT;
            when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(false);
            when(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).thenResolve(undefined);

            assert.isTrue(await service.isAlreadyPaid(req, dissolution));
            verify(transactionService.closeTransaction(TOKEN, TRANSACTION_ID)).once();
        });

        it("should not close the transaction again if it is already paid", async () => {
            dissolution.transaction_id = TRANSACTION_ID;
            dissolution.payment_method = PaymentMethod.ACCOUNT;
            when(transactionService.isTransactionPaid(TOKEN, TRANSACTION_ID)).thenResolve(true);

            assert.isTrue(await service.isAlreadyPaid(req, dissolution));
            verify(transactionService.closeTransaction(anything(), anything())).never();
        });
    });
});
