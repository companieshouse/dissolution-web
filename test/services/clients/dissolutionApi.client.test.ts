import axios, { AxiosError, AxiosInstance, AxiosResponse } from "axios";
import { assert } from "chai";
import { StatusCodes } from "http-status-codes";
import sinon from "sinon";
import { EMAIL, TOKEN } from "test/fixtures/session.fixtures";

import DissolutionCreateResponse from "app/models/dto/dissolutionCreateResponse";
import DissolutionDirectorPatchRequest from "app/models/dto/dissolutionDirectorPatchRequest";
import DissolutionGetPaymentUIData from "app/models/dto/dissolutionGetPaymentUIData";
import DissolutionGetResendEmailResponse from "app/models/dto/dissolutionGetResendEmailResponse";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import DissolutionPatchRequest from "app/models/dto/dissolutionPatchRequest";
import DissolutionPatchResponse from "app/models/dto/dissolutionPatchResponse";
import DissolutionPaymentPatchRequest from "app/models/dto/dissolutionPaymentPatchRequest";
import DissolutionTransactionPaymentPatchRequest from "app/models/dto/dissolutionTransactionPaymentPatchRequest";
import PaymentItem from "app/models/dto/paymentItem";
import { DissolutionApiClient } from "app/services/clients/dissolutionApi.client";

import { generateAxiosError, generateAxiosResponse } from "test/fixtures/axios.fixtures";
import {
    generateDissolutionCreateDraftResponse,
    generateDissolutionCreateRequest,
    generateDissolutionCreateResponse,
    generateDissolutionDirectorPatchRequest,
    generateDissolutionGetPaymentUIData,
    generateDissolutionGetResendEmailResponse,
    generateDissolutionGetResponse,
    generateDissolutionPatchRequest,
    generateDissolutionPatchResponse,
    generateDissolutionPaymentPatchRequest,
} from "test/fixtures/dissolutionApi.fixtures";
import DissolutionCreateDraftResponse from "app/models/dto/dissolutionCreateDraftResponse";
import ApplicationLogger from "@companieshouse/structured-logging-node/lib/ApplicationLogger";
import { instance, mock } from "ts-mockito";

describe("DissolutionApiClient", () => {
    let axiosInstance: AxiosInstance;
    let client: DissolutionApiClient;
    let getStub: sinon.SinonStub;
    let postStub: sinon.SinonStub;
    let patchStub: sinon.SinonStub;
    let logger: ApplicationLogger;

    const DISSOLUTION_API_URL = "http://apiurl.com";
    const API_KEY = "some-api-key";
    const APPLICATION_REFERENCE = "ABC123";
    const COMPANY_NUMBER = "12345678";
    const TRANSACTION_ID = "111111-222222-333333";
    const OFFICER_ID = "123";
    const BODY = generateDissolutionCreateRequest();
    const GET_RESPONSE: AxiosResponse<DissolutionGetResponse> = generateAxiosResponse(generateDissolutionGetResponse());
    const CREATE_RESPONSE: AxiosResponse<DissolutionCreateResponse> = generateAxiosResponse(
        generateDissolutionCreateResponse()
    );
    const CREATE_DRAFT_RESPONSE: AxiosResponse<DissolutionCreateDraftResponse> = generateAxiosResponse(
        generateDissolutionCreateDraftResponse()
    );
    const PATCH_RESPONSE: AxiosResponse<DissolutionPatchResponse> = generateAxiosResponse(
        generateDissolutionPatchResponse()
    );

    beforeEach(() => {
        axiosInstance = axios.create();
        logger = mock(ApplicationLogger);

        client = new DissolutionApiClient(DISSOLUTION_API_URL, API_KEY, axiosInstance, instance(logger));
    });

    describe("createDissolution", () => {
        it("should create a dissolution request in the api and return reference number", async () => {
            postStub = sinon.stub().resolves(CREATE_RESPONSE);
            axiosInstance.post = postStub;

            const response = await client.createDissolution(TOKEN, COMPANY_NUMBER, BODY);

            const reqUrl: string = `${DISSOLUTION_API_URL}/dissolution-request/${COMPANY_NUMBER}`;

            assert.isTrue(postStub.called);

            const [url, body, config] = postStub.args[0];
            assert.equal(url, reqUrl);
            assert.equal(body, BODY);
            assert.equal(config.headers.Authorization, "Bearer " + TOKEN);
            assert.equal(config.headers["Content-Type"], "application/json");
            assert.equal(config.headers.Accept, "application/json");

            assert.equal(response, CREATE_RESPONSE.data);
        });
    });

    describe("getDissolution", () => {
        it("should return dissolution if dissolution is returned from the API", async () => {
            getStub = sinon.stub().resolves(GET_RESPONSE);
            axiosInstance.get = getStub;

            const response = await client.getDissolution(TOKEN, COMPANY_NUMBER);

            const reqUrl: string = `${DISSOLUTION_API_URL}/dissolution-request/${COMPANY_NUMBER}`;

            assert.isTrue(getStub.called);

            const [url, config] = getStub.args[0];
            assert.equal(url, reqUrl);
            assert.equal(config.headers.Authorization, "Bearer " + TOKEN);
            assert.equal(config.headers["Content-Type"], "application/json");
            assert.equal(config.headers.Accept, "application/json");

            assert.equal(response, GET_RESPONSE.data);
        });

        it("should throw an error if any other error than 404 occurs", async () => {
            const error: AxiosError = generateAxiosError(generateDissolutionGetResponse());
            error.response!.status = StatusCodes.BAD_REQUEST;

            getStub = sinon.stub().rejects(error);
            axiosInstance.get = getStub;

            try {
                await client.getDissolution(TOKEN, COMPANY_NUMBER);
                assert.fail();
            } catch (e: any) {
                assert.equal(e.response!.status, error.response!.status);
            }

            const reqUrl: string = `${DISSOLUTION_API_URL}/dissolution-request/${COMPANY_NUMBER}`;

            assert.isTrue(getStub.called);

            const [url, config] = getStub.args[0];
            assert.equal(url, reqUrl);
            assert.equal(config.headers.Authorization, "Bearer " + TOKEN);
            assert.equal(config.headers["Content-Type"], "application/json");
            assert.equal(config.headers.Accept, "application/json");
        });

        it("should return null if dissolution does not exist for the provided company", async () => {
            getStub = sinon.stub().rejects({
                response: {
                    status: StatusCodes.NOT_FOUND,
                },
            });
            axiosInstance.get = getStub;

            const response = await client.getDissolution(TOKEN, COMPANY_NUMBER);

            const reqUrl: string = `${DISSOLUTION_API_URL}/dissolution-request/${COMPANY_NUMBER}`;

            assert.isTrue(getStub.called);

            const [url, config] = getStub.args[0];
            assert.equal(url, reqUrl);
            assert.equal(config.headers.Authorization, "Bearer " + TOKEN);
            assert.equal(config.headers["Content-Type"], "application/json");
            assert.equal(config.headers.Accept, "application/json");

            assert.isNull(response);
        });
    });

    describe("sendEmailNotification", () => {
        const GET_RESEND_EMAIL_RESPONSE: AxiosResponse<DissolutionGetResendEmailResponse> = generateAxiosResponse(
            generateDissolutionGetResendEmailResponse()
        );
        it("should return a boolean success status from the API", async () => {
            postStub = sinon.stub().resolves(GET_RESEND_EMAIL_RESPONSE);
            axiosInstance.post = postStub;

            const response = await client.sendEmailNotification(COMPANY_NUMBER, EMAIL);

            const reqUrl: string = `${DISSOLUTION_API_URL}/dissolution-request/${COMPANY_NUMBER}/resend-email/${EMAIL}`;

            assert.isTrue(postStub.called);

            const [url, coNum, config] = postStub.args[0];

            assert.equal(url, reqUrl);
            assert.equal(coNum, COMPANY_NUMBER);
            assert.equal(config.headers.Authorization, API_KEY);
            assert.equal(config.headers["Content-Type"], "application/json");
            assert.equal(config.headers.Accept, "application/json");
            assert.equal(response.reminderSent, GET_RESEND_EMAIL_RESPONSE.data.reminderSent);
        });
    });

    describe("getDissolutionPaymentUIData", () => {
        const GET_PAYMENT_UI_DATA_RESPONSE: AxiosResponse<DissolutionGetPaymentUIData> = generateAxiosResponse(
            generateDissolutionGetPaymentUIData()
        );

        let getPaymentUIDataStub: sinon.SinonStub;

        it("should return dissolution payment UI data from the API", async () => {
            getPaymentUIDataStub = sinon.stub().resolves(GET_PAYMENT_UI_DATA_RESPONSE);
            axiosInstance.get = getPaymentUIDataStub;

            const response = await client.getDissolutionPaymentUIData(APPLICATION_REFERENCE);

            const reqUrl: string = `${DISSOLUTION_API_URL}/dissolution-request/${APPLICATION_REFERENCE}/payment`;

            assert.isTrue(getPaymentUIDataStub.called);

            const [url, config] = getPaymentUIDataStub.args[0];
            assert.equal(url, reqUrl);
            assert.equal(config.headers.Authorization, API_KEY);
            assert.equal(config.headers["Content-Type"], "application/json");
            assert.equal(config.headers.Accept, "application/json");
            assert.equal(response, GET_PAYMENT_UI_DATA_RESPONSE.data);
        });
    });

    describe("getTransactionDissolutionCosts", () => {
        it("should return the transaction dissolution costs from the API using the API key", async () => {
            const costs: PaymentItem[] = generateDissolutionGetPaymentUIData().items;
            const getCostsStub: sinon.SinonStub = sinon.stub().resolves(generateAxiosResponse(costs));
            axiosInstance.get = getCostsStub;

            const response = await client.getTransactionDissolutionCosts(COMPANY_NUMBER, TRANSACTION_ID);

            const [url, config] = getCostsStub.args[0];
            assert.equal(
                url,
                `${DISSOLUTION_API_URL}/company/${COMPANY_NUMBER}/transactions/${TRANSACTION_ID}/dissolution/costs`
            );
            assert.equal(config.headers.Authorization, API_KEY);
            assert.equal(config.headers["Content-Type"], "application/json");
            assert.equal(config.headers.Accept, "application/json");
            assert.equal(response, costs);
        });
    });

    describe("patchDissolution", () => {
        it("should update a dissolution from the dissolution patch request", async () => {
            const request: DissolutionPatchRequest = generateDissolutionPatchRequest();

            patchStub = sinon.stub().resolves(PATCH_RESPONSE);
            axiosInstance.patch = patchStub;

            const response: DissolutionPatchResponse = await client.patchDissolution(TOKEN, COMPANY_NUMBER, request);

            const reqUrl: string = `${DISSOLUTION_API_URL}/dissolution-request/${COMPANY_NUMBER}`;

            assert.isTrue(patchStub.called);

            const [url, body, config] = patchStub.args[0];
            assert.equal(url, reqUrl);
            assert.equal(body, request);
            assert.equal(config.headers.Authorization, "Bearer " + TOKEN);
            assert.equal(config.headers["Content-Type"], "application/json");
            assert.equal(config.headers.Accept, "application/json");

            assert.equal(response, PATCH_RESPONSE.data);
        });
    });

    describe("patchDissolutionDirector", () => {
        const DIRECTOR_ID: string = "abc123";

        it("should update a dissolution director from the dissolution director patch request", async () => {
            const request: DissolutionDirectorPatchRequest = generateDissolutionDirectorPatchRequest();

            patchStub = sinon.stub().resolves();
            axiosInstance.patch = patchStub;

            await client.patchDissolutionDirector(TOKEN, COMPANY_NUMBER, DIRECTOR_ID, request);

            const reqUrl: string = `${DISSOLUTION_API_URL}/dissolution-request/${COMPANY_NUMBER}/directors/${DIRECTOR_ID}`;

            assert.isTrue(patchStub.called);

            const [url, body, config] = patchStub.args[0];
            assert.equal(url, reqUrl);
            assert.equal(body, request);
            assert.equal(config.headers.Authorization, "Bearer " + TOKEN);
            assert.equal(config.headers["Content-Type"], "application/json");
            assert.equal(config.headers.Accept, "application/json");
        });
    });

    describe("patchDissolutionPaymentData", () => {
        const request: DissolutionPaymentPatchRequest = generateDissolutionPaymentPatchRequest();

        it("should update the payment details of a dissolution from the dissolution payment patch request", () => {
            patchStub = sinon.stub().resolves();
            axiosInstance.patch = patchStub;

            assert.doesNotThrow(async () => await client.patchDissolutionPaymentData(APPLICATION_REFERENCE, request));

            assert.isTrue(patchStub.called);
        });

        it("should throw an error if there was an issue with the request", async () => {
            const error: AxiosError = generateAxiosError({});
            error.response!.status = StatusCodes.INTERNAL_SERVER_ERROR;

            patchStub = sinon.stub().rejects(error);
            axiosInstance.patch = patchStub;

            try {
                await client.patchDissolutionPaymentData(APPLICATION_REFERENCE, request);
                assert.fail();
            } catch (err: any) {
                assert.equal(err.response!.status, error.response!.status);
            }

            assert.isTrue(patchStub.called);
        });
    });

    describe("transaction dissolution API", () => {
        const BASE_URL: string = `${DISSOLUTION_API_URL}/company/${COMPANY_NUMBER}/transactions/${TRANSACTION_ID}/dissolution`;

        const assertOAuthConfig = (config: any): void => {
            assert.equal(config.headers.Authorization, "Bearer " + TOKEN);
            assert.equal(config.headers["Content-Type"], "application/json");
            assert.equal(config.headers.Accept, "application/json");
        };

        const generateStatusError = (status: number): AxiosError => {
            const error: AxiosError = generateAxiosError({});
            error.response!.status = status;
            return error;
        };

        const generateNetworkError = (code: string = "ERR_NETWORK"): AxiosError => {
            const error: AxiosError = generateAxiosError({});
            error.response = undefined;
            error.code = code;
            return error;
        };

        describe("createDraftDissolution", () => {
            it("should create a draft dissolution in the api and return dissolution id", async () => {
                postStub = sinon.stub().resolves(CREATE_DRAFT_RESPONSE);
                axiosInstance.post = postStub;

                const response = await client.createDraftDissolution(TOKEN, COMPANY_NUMBER, TRANSACTION_ID);

                assert.isTrue(postStub.called);

                const [url, body, config] = postStub.args[0];
                assert.equal(url, BASE_URL);
                assert.isUndefined(body);
                assert.equal(response, CREATE_DRAFT_RESPONSE.data);
                assertOAuthConfig(config);
            });

            const failureCases = [
                StatusCodes.BAD_REQUEST,
                StatusCodes.NOT_FOUND,
                StatusCodes.CONFLICT,
                StatusCodes.INTERNAL_SERVER_ERROR,
            ];

            failureCases.forEach(status => {
                it(`should propagate a ${status} error from the API when create a draft dissolution fails`, async () => {
                    postStub = sinon.stub().rejects(generateStatusError(status));
                    axiosInstance.post = postStub;
                    try {
                        await client.createDraftDissolution(TOKEN, COMPANY_NUMBER, TRANSACTION_ID);
                        assert.fail();
                    } catch (e: any) {
                        assert.equal(e.response.status, status);
                    }
                });
            });
        });

        describe("initiateDissolution", () => {
            it("should POST the initiation request to the initiation endpoint", async () => {
                postStub = sinon.stub().resolves(generateAxiosResponse(undefined));
                axiosInstance.post = postStub;

                await client.initiateDissolution(TOKEN, COMPANY_NUMBER, TRANSACTION_ID, BODY);

                const [url, body, config] = postStub.args[0];
                assert.equal(url, `${BASE_URL}/initiation`);
                assert.equal(body, BODY);
                assertOAuthConfig(config);
            });

            const failureCases = [
                StatusCodes.BAD_REQUEST,
                StatusCodes.NOT_FOUND,
                StatusCodes.CONFLICT,
                StatusCodes.UNPROCESSABLE_ENTITY,
                StatusCodes.INTERNAL_SERVER_ERROR,
            ];

            failureCases.forEach(status => {
                it(`should propagate a ${status} error from the API when initiate dissolution fails`, async () => {
                    postStub = sinon.stub().rejects(generateStatusError(status));
                    axiosInstance.post = postStub;
                    try {
                        await client.initiateDissolution(TOKEN, COMPANY_NUMBER, TRANSACTION_ID, BODY);
                        assert.fail();
                    } catch (e: any) {
                        assert.equal(e.response.status, status);
                    }
                });
            });
        });

        describe("patchTransactionDissolutionPayment", () => {
            const request: DissolutionTransactionPaymentPatchRequest = {
                account_number: "1234567890",
                paid_at: new Date(),
            };

            it("should PATCH the account payment to the payment endpoint", async () => {
                patchStub = sinon.stub().resolves(generateAxiosResponse(undefined));
                axiosInstance.patch = patchStub;

                await client.patchTransactionDissolutionPaymentData(TOKEN, COMPANY_NUMBER, TRANSACTION_ID, request);

                const [url, body, config] = patchStub.args[0];
                assert.equal(url, `${BASE_URL}/payment`);
                assert.equal(body, request);
                assertOAuthConfig(config);
            });

            it("should propagate an error from the API when recording the account payment fails", async () => {
                patchStub = sinon.stub().rejects(generateStatusError(StatusCodes.BAD_REQUEST));
                axiosInstance.patch = patchStub;
                try {
                    await client.patchTransactionDissolutionPaymentData(TOKEN, COMPANY_NUMBER, TRANSACTION_ID, request);
                    assert.fail();
                } catch (e: any) {
                    assert.equal(e.response.status, StatusCodes.BAD_REQUEST);
                }
            });
        });

        describe("patchDissolutionApproval", () => {
            const request: DissolutionPatchRequest = generateDissolutionPatchRequest();

            it("should PATCH the approval to the approve endpoint", async () => {
                patchStub = sinon.stub().resolves(generateAxiosResponse(undefined));
                axiosInstance.patch = patchStub;

                await client.patchDissolutionApproval(TOKEN, COMPANY_NUMBER, TRANSACTION_ID, request);

                const [url, body, config] = patchStub.args[0];
                assert.equal(url, `${BASE_URL}/approve`);
                assert.equal(body, request);
                assertOAuthConfig(config);
            });

            const failureCases = [
                StatusCodes.BAD_REQUEST,
                StatusCodes.NOT_FOUND,
                StatusCodes.CONFLICT,
                StatusCodes.INTERNAL_SERVER_ERROR,
            ];

            failureCases.forEach(status => {
                it(`should propagate a ${status} error from the API when patch dissolution approval fails`, async () => {
                    patchStub = sinon.stub().rejects(generateStatusError(status));
                    axiosInstance.patch = patchStub;
                    try {
                        await client.patchDissolutionApproval(TOKEN, COMPANY_NUMBER, TRANSACTION_ID, request);
                        assert.fail();
                    } catch (e: any) {
                        assert.equal(e.response.status, status);
                    }
                });
            });
        });

        describe("resendSignatoryNotification", () => {
            it("should POST to the signature-notification endpoint and return reminderSent true on success", async () => {
                const apiResponse = generateAxiosResponse(undefined);
                apiResponse.status = StatusCodes.OK;
                postStub = sinon.stub().resolves(apiResponse);
                axiosInstance.post = postStub;

                const response = await client.resendSignatoryNotification(
                    TOKEN,
                    COMPANY_NUMBER,
                    TRANSACTION_ID,
                    OFFICER_ID
                );

                const [url, body, config] = postStub.args[0];
                assert.equal(url, `${BASE_URL}/signatories/${OFFICER_ID}/signature-notification`);
                assert.isUndefined(body);
                assertOAuthConfig(config);
                assert.isTrue(response.reminderSent);
            });

            it("should return reminderSent false when the status is not 200", async () => {
                const apiResponse = generateAxiosResponse(undefined);
                apiResponse.status = StatusCodes.NO_CONTENT;
                postStub = sinon.stub().resolves(apiResponse);
                axiosInstance.post = postStub;

                const response = await client.resendSignatoryNotification(
                    TOKEN,
                    COMPANY_NUMBER,
                    TRANSACTION_ID,
                    OFFICER_ID
                );

                assert.isFalse(response.reminderSent);
            });

            const failureCases = [StatusCodes.BAD_REQUEST, StatusCodes.NOT_FOUND, StatusCodes.CONFLICT];

            failureCases.forEach(status => {
                it(`should return reminderSent false when API returns a ${status}`, async () => {
                    const error = generateStatusError(status);
                    axiosInstance.post = sinon.stub().rejects(error);
                    try {
                        await client.resendSignatoryNotification(TOKEN, COMPANY_NUMBER, TRANSACTION_ID, OFFICER_ID);
                        assert.fail("Expected error to be thrown");
                    } catch (e) {
                        assert.equal(e, error);
                    }
                });
            });

            it("should return reminderSent false when API returns a 500", async () => {
                axiosInstance.post = sinon.stub().rejects(generateStatusError(StatusCodes.INTERNAL_SERVER_ERROR));
                const response = await client.resendSignatoryNotification(
                    TOKEN,
                    COMPANY_NUMBER,
                    TRANSACTION_ID,
                    OFFICER_ID
                );
                assert.isFalse(response.reminderSent);
            });

            ["ERR_NETWORK", "ECONNABORTED", "ECONNRESET"].forEach(code => {
                it(`should return reminderSent false on a network error (${code})`, async () => {
                    axiosInstance.post = sinon.stub().rejects(generateNetworkError(code));
                    const response = await client.resendSignatoryNotification(
                        TOKEN,
                        COMPANY_NUMBER,
                        TRANSACTION_ID,
                        OFFICER_ID
                    );
                    assert.isFalse(response.reminderSent);
                });
            });

            it("should rethrow non-Axios errors", async () => {
                const error = new Error("boom");
                axiosInstance.post = sinon.stub().rejects(error);
                try {
                    await client.resendSignatoryNotification(TOKEN, COMPANY_NUMBER, TRANSACTION_ID, OFFICER_ID);
                    assert.fail("Expected error to be thrown");
                } catch (e) {
                    assert.equal(e, error);
                }
            });
        });

        describe("updateSignatoryDetails", () => {
            const request: DissolutionDirectorPatchRequest = generateDissolutionDirectorPatchRequest();

            it("should PATCH the signatory details to the signatory endpoint", async () => {
                patchStub = sinon.stub().resolves(generateAxiosResponse(undefined));
                axiosInstance.patch = patchStub;

                await client.updateSignatoryDetails(TOKEN, COMPANY_NUMBER, TRANSACTION_ID, OFFICER_ID, request);

                const [url, body, config] = patchStub.args[0];
                assert.equal(url, `${BASE_URL}/signatories/${OFFICER_ID}`);
                assert.equal(body, request);
                assertOAuthConfig(config);
            });

            const failureCases = [
                StatusCodes.BAD_REQUEST,
                StatusCodes.NOT_FOUND,
                StatusCodes.CONFLICT,
                StatusCodes.INTERNAL_SERVER_ERROR,
            ];

            failureCases.forEach(status => {
                it(`should propagate a ${status} error from the API when updating a signatory's details fails`, async () => {
                    patchStub = sinon.stub().rejects(generateStatusError(status));
                    axiosInstance.patch = patchStub;
                    try {
                        await client.updateSignatoryDetails(TOKEN, COMPANY_NUMBER, TRANSACTION_ID, OFFICER_ID, request);
                        assert.fail();
                    } catch (e: any) {
                        assert.equal(e.response.status, status);
                    }
                });
            });
        });
    });
});
