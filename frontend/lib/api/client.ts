/**
 * The one shared API module for the frontend.
 *
 * - Base URL comes from NEXT_PUBLIC_API_URL (defaults to the same-origin
 *   "/api/v1", which next.config.js proxies to the backend).
 * - Bearer access token is attached automatically from local storage.
 * - A 401 triggers a single-flight refresh; the original request is retried
 *   once with the new access token.
 * - Every failure surfaces as an ApiError carrying the backend's
 *   { error: { code, message, details } } shape (422 validation errors are
 *   mapped into the same shape).
 *
 * No component should call fetch() directly — go through this module.
 */
import type { components, operations } from "./schema";

export type TokenResponse = components["schemas"]["TokenResponse"];
export type UserMeRead = components["schemas"]["UserMeRead"];
export type UserUpdate = components["schemas"]["UserUpdate"];
// Step 3 talent readiness (profile/resume/practice scores), NOT the 5f
// startup checklist: the backend has two schemas of this name, so the
// generated keys are module-qualified.
export type TalentReadinessRead =
  components["schemas"]["app__schemas__profile__ReadinessRead"];
export type DeleteRequestRead = components["schemas"]["DeleteRequestRead"];
export type SkillRead = components["schemas"]["SkillRead"];
export type RegisterRequest = components["schemas"]["RegisterRequest"];
export type RegisterResponse = components["schemas"]["RegisterResponse"];
export type LoginRequest = components["schemas"]["LoginRequest"];
export type VerifyEmailRequest = components["schemas"]["VerifyEmailRequest"];
export type ResendVerificationRequest = components["schemas"]["ResendVerificationRequest"];
export type ForgotPasswordRequest = components["schemas"]["ForgotPasswordRequest"];
export type ResetPasswordRequest = components["schemas"]["ResetPasswordRequest"];
export type MessageResponse = components["schemas"]["MessageResponse"];
export type VerifyEmailResponse = components["schemas"]["VerifyEmailResponse"];
export type UserRole = components["schemas"]["UserRole"];
export type OrganizationCreate = components["schemas"]["OrganizationCreate"];
export type OrganizationUpdate = components["schemas"]["OrganizationUpdate"];
export type OrganizationRead = components["schemas"]["OrganizationRead"];
export type OrganizationPublicRead = components["schemas"]["OrganizationPublicRead"];
export type MemberRead = components["schemas"]["MemberRead"];
export type MemberUpdate = components["schemas"]["MemberUpdate"];
export type InviteCreate = components["schemas"]["InviteCreate"];
export type InviteRead = components["schemas"]["InviteRead"];
export type MemberPage = components["schemas"]["MemberPage"];
export type TeamSummary = components["schemas"]["TeamSummary"];
export type BulkMemberAction = components["schemas"]["BulkMemberAction"];
export type BulkMemberResult = components["schemas"]["BulkMemberResult"];
export type BulkInviteRevoke = components["schemas"]["BulkInviteRevoke"];
export type BulkInviteResult = components["schemas"]["BulkInviteResult"];
export type OrgRole = components["schemas"]["OrgRole"];
export type Department = components["schemas"]["Department"];
export type TalentProfileRead = components["schemas"]["TalentProfileRead"];
export type TalentProfileUpdate = components["schemas"]["TalentProfileUpdate"];
export type MentorProfileRead = components["schemas"]["MentorProfileRead"];
export type MentorProfileUpdate = components["schemas"]["MentorProfileUpdate"];
export type NotificationPreferenceRead = components["schemas"]["NotificationPreferenceRead"];
export type NotificationPreferenceUpdate = components["schemas"]["NotificationPreferenceUpdate"];
export type StartupProfileRead = components["schemas"]["StartupProfileRead"];
export type StartupProfileUpdate = components["schemas"]["StartupProfileUpdate"];
export type StartupProfilePublicRead = components["schemas"]["StartupProfilePublicRead"];
export type StartupStage = components["schemas"]["StartupStage"];
export type ProfileVisibility = components["schemas"]["ProfileVisibility"];
export type MilestoneStatus = components["schemas"]["MilestoneStatus"];
export type MilestoneCreate = components["schemas"]["MilestoneCreate"];
export type MilestoneUpdate = components["schemas"]["MilestoneUpdate"];
export type MilestoneRead = components["schemas"]["MilestoneRead"];
export type MilestonePage = components["schemas"]["MilestonePage"];
export type TaskStatus = components["schemas"]["TaskStatus"];
export type TaskPriority = components["schemas"]["TaskPriority"];
export type TaskCreate = components["schemas"]["TaskCreate"];
export type TaskUpdate = components["schemas"]["TaskUpdate"];
export type TaskMove = components["schemas"]["TaskMove"];
export type TaskRead = components["schemas"]["TaskRead"];
export type TaskPage = components["schemas"]["TaskPage"];
export type ReadinessStatus = components["schemas"]["ReadinessStatus"];
export type ReadinessCriterionRead = components["schemas"]["ReadinessCriterionRead"];
export type ReadinessBoard = components["schemas"]["ReadinessBoard"];
export type ReadinessSummary = components["schemas"]["ReadinessSummary"];
export type ReadinessUpdate = components["schemas"]["ReadinessUpdate"];
export type ReadinessReject = components["schemas"]["ReadinessReject"];
// Step 15a: admin console accounts and access.
export type AdminPermissionLevel = components["schemas"]["AdminPermissionLevel"];
export type AdminLoginRequest = components["schemas"]["AdminLoginRequest"];
export type AdminLoginResponse = components["schemas"]["AdminLoginResponse"];
export type AdminMfaVerifyRequest = components["schemas"]["AdminMfaVerifyRequest"];
export type AdminTokenResponse = components["schemas"]["AdminTokenResponse"];
export type AdminMeRead = components["schemas"]["AdminMeRead"];
export type AdminMeUpdate = components["schemas"]["AdminMeUpdate"];
export type AdminPermissionRead = components["schemas"]["AdminPermissionRead"];
export type AdminSessionRead = components["schemas"]["AdminSessionRead"];
export type AdminSessionPage = components["schemas"]["AdminSessionPage"];
export type AdminStaffRead = components["schemas"]["AdminStaffRead"];
export type AdminStaffUpdate = components["schemas"]["AdminStaffUpdate"];
export type AdminStaffPage = components["schemas"]["AdminStaffPage"];
export type RecoveryCodesRegenerateRequest =
  components["schemas"]["RecoveryCodesRegenerateRequest"];
export type RecoveryCodesResponse = components["schemas"]["RecoveryCodesResponse"];
// Step 15b: admin audit log.
export type AuditCategory = components["schemas"]["AuditCategory"];
export type AuditOutcome = components["schemas"]["AuditOutcome"];
export type AuditEventRead = components["schemas"]["AuditEventRead"];
export type AuditEventDetail = components["schemas"]["AuditEventDetail"];
export type AuditEventPage = components["schemas"]["AuditEventPage"];
export type AuditSummary = components["schemas"]["AuditSummary"];
export type AuditIntegrityCheckRead = components["schemas"]["AuditIntegrityCheckRead"];
export type AuditIntegrityCheckPage = components["schemas"]["AuditIntegrityCheckPage"];
export type AuditExportCreate = components["schemas"]["AuditExportCreate"];
export type AuditExportRead = components["schemas"]["AuditExportRead"];
export type AuditExportPage = components["schemas"]["AuditExportPage"];
export type AuditExportDownload = components["schemas"]["AuditExportDownload"];
export type ExportStatus = components["schemas"]["ExportStatus"];
// Step 15c: admin users and organizations.
export type AccountStatus = components["schemas"]["AccountStatus"];
export type ReviewState = components["schemas"]["ReviewState"];
export type AdminUserListItem = components["schemas"]["AdminUserListItem"];
export type AdminUserPage = components["schemas"]["AdminUserPage"];
export type AdminUserSummary = components["schemas"]["AdminUserSummary"];
export type AdminUserDetail = components["schemas"]["AdminUserDetail"];
export type AdminUserSession = components["schemas"]["AdminUserSession"];
export type AdminUserVerificationUpdate = components["schemas"]["AdminUserVerificationUpdate"];
export type AdminUserDeleteRequest = components["schemas"]["AdminUserDeleteRequest"];
export type AdminOrgListItem = components["schemas"]["AdminOrgListItem"];
export type AdminOrgPage = components["schemas"]["AdminOrgPage"];
export type AdminOrgDetail = components["schemas"]["AdminOrgDetail"];
export type AdminOrgVerificationUpdate = components["schemas"]["AdminOrgVerificationUpdate"];
// Step 15d: verification requests (admin queue and applicant submission).
export type VerificationType = components["schemas"]["VerificationType"];
export type VerificationStatus = components["schemas"]["VerificationStatus"];
export type VerificationRisk = components["schemas"]["RiskTier"];
export type VerificationCheckResult = components["schemas"]["CheckResult"];
export type AdminVerificationListItem = components["schemas"]["AdminVerificationListItem"];
export type AdminVerificationPage = components["schemas"]["AdminVerificationPage"];
export type AdminVerificationSummary = components["schemas"]["AdminVerificationSummary"];
export type AdminVerificationDetail = components["schemas"]["AdminVerificationDetail"];
export type AdminVerificationCheck = components["schemas"]["AdminVerificationCheck"];
export type VerificationCheckUpdate = components["schemas"]["VerificationCheckUpdate"];
export type VerificationRejection = components["schemas"]["VerificationRejection"];
export type MyVerification = components["schemas"]["MyVerification"];
export type MyVerificationPage = components["schemas"]["MyVerificationPage"];
export type VerificationOption = components["schemas"]["VerificationOption"];
export type VerificationCreate = components["schemas"]["VerificationCreate"];
// Step 15e: moderation cases and user reports (admin console).
export type ModerationTarget = components["schemas"]["ModerationTarget"];
export type ModerationCaseStatus = components["schemas"]["CaseStatus"];
export type ModerationSeverity = components["schemas"]["SeverityLevel"];
export type ModerationPriority = components["schemas"]["CasePriority"];
export type ModerationResolutionAction = components["schemas"]["ResolutionAction"];
export type ReportCategory = components["schemas"]["ReportCategory"];
export type SlaState = NonNullable<components["schemas"]["AdminCaseListItem"]["sla_state"]>;
export type AdminCaseListItem = components["schemas"]["AdminCaseListItem"];
export type AdminCasePage = components["schemas"]["AdminCasePage"];
export type AdminCaseDetail = components["schemas"]["AdminCaseDetail"];
export type AdminCaseSubject = components["schemas"]["AdminCaseSubject"];
export type AdminCaseReport = components["schemas"]["AdminCaseReport"];
export type AdminCaseHistoryItem = components["schemas"]["AdminCaseHistoryItem"];
export type AdminModerationSummary = components["schemas"]["AdminModerationSummary"];
export type AdminReportListItem = components["schemas"]["AdminReportListItem"];
export type AdminReportPage = components["schemas"]["AdminReportPage"];
export type AdminReportCounts = components["schemas"]["AdminReportCounts"];
export type AdminReportDetail = components["schemas"]["AdminReportDetail"];
export type CaseCreate = components["schemas"]["CaseCreate"];
export type CaseUpdate = components["schemas"]["CaseUpdate"];
export type CaseAssign = components["schemas"]["CaseAssign"];
export type CaseResolve = components["schemas"]["CaseResolve"];
// Step 15f: appeals of moderation decisions and disputes between parties.
export type AppealOutcome = NonNullable<components["schemas"]["AdminAppealListItem"]["outcome"]>;
export type AppealCreate = components["schemas"]["AppealCreate"];
export type MyAppeal = components["schemas"]["MyAppeal"];
export type MyDecision = components["schemas"]["MyDecision"];
export type MyDecisionPage = components["schemas"]["MyDecisionPage"];
export type AdminAppealListItem = components["schemas"]["AdminAppealListItem"];
export type AdminAppealPage = components["schemas"]["AdminAppealPage"];
export type AdminAppealDetail = components["schemas"]["AdminAppealDetail"];
export type AdminAppealRecord = components["schemas"]["AdminAppealRecord"];
export type AppealDecide = components["schemas"]["AppealDecide"];
export type AdminDisputeListItem = components["schemas"]["AdminDisputeListItem"];
export type AdminDisputePage = components["schemas"]["AdminDisputePage"];
export type AdminDisputeDetail = components["schemas"]["AdminDisputeDetail"];
export type DisputeCreate = components["schemas"]["DisputeCreate"];
export type DisputeUpdate = components["schemas"]["DisputeUpdate"];
export type DisputeResolve = components["schemas"]["DisputeResolve"];
export type DisputeContext = NonNullable<components["schemas"]["DisputeCreate"]["context_type"]>;
// Step 15g: trust policies, rules, blocklists, fraud detections, security alerts.
export type PolicyListItem = components["schemas"]["PolicyListItem"];
export type PolicyPage = components["schemas"]["PolicyPage"];
export type PolicyDetail = components["schemas"]["PolicyDetail"];
export type PolicyCreate = components["schemas"]["PolicyCreate"];
export type PolicyUpdate = components["schemas"]["PolicyUpdate"];
export type PolicySurface = components["schemas"]["PolicySurface"];
export type PolicyAction = components["schemas"]["PolicyAction"];
export type PolicyStatus = components["schemas"]["PolicyStatus"];
export type RuleView = components["schemas"]["RuleView"];
export type RulePage = components["schemas"]["RulePage"];
export type RuleCreate = components["schemas"]["RuleCreate"];
export type RuleUpdate = components["schemas"]["RuleUpdate"];
export type RuleType = components["schemas"]["RuleType"];
export type RuleState = components["schemas"]["RuleState"];
export type BlocklistListItem = components["schemas"]["BlocklistListItem"];
export type BlocklistPage = components["schemas"]["BlocklistPage"];
export type BlocklistDetail = components["schemas"]["BlocklistDetail"];
export type BlocklistCreate = components["schemas"]["BlocklistCreate"];
export type BlocklistUpdate = components["schemas"]["BlocklistUpdate"];
export type EvaluateRequest = components["schemas"]["EvaluateRequest"];
export type EvaluateResult = components["schemas"]["EvaluateResult"];
export type ThreatType = components["schemas"]["ThreatType"];
export type DetectionStatus = components["schemas"]["DetectionStatus"];
export type AdminDetectionListItem = components["schemas"]["AdminDetectionListItem"];
export type AdminDetectionPage = components["schemas"]["AdminDetectionPage"];
export type AdminDetectionDetail = components["schemas"]["AdminDetectionDetail"];
export type DetectionReview = components["schemas"]["DetectionReview"];
export type AlertType = components["schemas"]["AlertType"];
export type AlertStatus = components["schemas"]["AlertStatus"];
export type AdminAlertItem = components["schemas"]["AdminAlertItem"];
export type AdminAlertPage = components["schemas"]["AdminAlertPage"];
export type AlertUpdate = components["schemas"]["AlertUpdate"];
// Step 15h: help articles, ticket categories, support tickets and replies.
export type HelpArticleStatus = components["schemas"]["HelpArticleStatus"];
export type HelpArticleListItem = components["schemas"]["HelpArticleListItem"];
export type HelpArticlePage = components["schemas"]["HelpArticlePage"];
export type HelpArticleRead = components["schemas"]["HelpArticleRead"];
export type AdminHelpArticleListItem = components["schemas"]["AdminHelpArticleListItem"];
export type AdminHelpArticlePage = components["schemas"]["AdminHelpArticlePage"];
export type AdminHelpArticleCounts = components["schemas"]["AdminHelpArticleCounts"];
export type AdminHelpArticleDetail = components["schemas"]["AdminHelpArticleDetail"];
export type HelpArticleCreate = components["schemas"]["HelpArticleCreate"];
export type HelpArticleUpdate = components["schemas"]["HelpArticleUpdate"];
export type TicketStatus = components["schemas"]["TicketStatus"];
export type TicketPriority = components["schemas"]["TicketPriority"];
export type TicketSlaState = components["schemas"]["TicketSlaState"];
export type TicketCategoryRef = components["schemas"]["TicketCategoryRef"];
export type TicketCategoryList = components["schemas"]["TicketCategoryList"];
export type TicketCreate = components["schemas"]["TicketCreate"];
export type TicketReply = components["schemas"]["TicketReply"];
export type MyTicketListItem = components["schemas"]["MyTicketListItem"];
export type MyTicketPage = components["schemas"]["MyTicketPage"];
export type MyTicketDetail = components["schemas"]["MyTicketDetail"];
export type MyTicketMessage = components["schemas"]["MyTicketMessage"];
export type AdminTicketListItem = components["schemas"]["AdminTicketListItem"];
export type AdminTicketPage = components["schemas"]["AdminTicketPage"];
export type AdminTicketCounts = components["schemas"]["AdminTicketCounts"];
export type AdminTicketDetail = components["schemas"]["AdminTicketDetail"];
export type AdminTicketMessage = components["schemas"]["AdminTicketMessage"];
export type StaffTicketMessage = components["schemas"]["StaffTicketMessage"];
export type TicketUpdate = components["schemas"]["TicketUpdate"];
// Step 15i: data-rights and authority requests, consent notices and decisions.
export type DataRequestType = components["schemas"]["DataRequestType"];
export type DataRequestStatus = components["schemas"]["DataRequestStatus"];
export type AdminDataRequestListItem = components["schemas"]["AdminDataRequestListItem"];
export type AdminDataRequestPage = components["schemas"]["AdminDataRequestPage"];
export type AdminDataRequestCounts = components["schemas"]["AdminDataRequestCounts"];
export type AdminDataRequestDetail = components["schemas"]["AdminDataRequestDetail"];
export type DataRequestCreate = components["schemas"]["DataRequestCreate"];
export type DataRequestUpdate = components["schemas"]["DataRequestUpdate"];
export type DataRequestClose = components["schemas"]["DataRequestClose"];
export type ConsentStatus = components["schemas"]["ConsentStatus"];
export type AdminConsentRecordItem = components["schemas"]["AdminConsentRecordItem"];
export type AdminConsentRecordPage = components["schemas"]["AdminConsentRecordPage"];
export type AdminConsentRecordDetail = components["schemas"]["AdminConsentRecordDetail"];
export type ConsentRecordCreate = components["schemas"]["ConsentRecordCreate"];
export type ConsentRecordUpdate = components["schemas"]["ConsentRecordUpdate"];
export type MyConsentItem = components["schemas"]["MyConsentItem"];
export type MyConsentList = components["schemas"]["MyConsentList"];
export type ConsentDecision = components["schemas"]["ConsentDecision"];
// Step 15j: compliance registers (processing records, vendors, DPIAs).
export type LegalBasis = components["schemas"]["LegalBasis"];
export type ComplianceRiskTier = components["schemas"]["RiskTier"];
export type ProcessingStatus = components["schemas"]["ProcessingStatus"];
export type ProcessingRecordRead = components["schemas"]["ProcessingRecordRead"];
export type ProcessingRecordPage = components["schemas"]["ProcessingRecordPage"];
export type ProcessingRecordDetail = components["schemas"]["ProcessingRecordDetail"];
export type ProcessingRecordCreate = components["schemas"]["ProcessingRecordCreate"];
export type ProcessingRecordUpdate = components["schemas"]["ProcessingRecordUpdate"];
export type VendorStatus = components["schemas"]["VendorStatus"];
export type VendorRead = components["schemas"]["VendorRead"];
export type VendorPage = components["schemas"]["VendorPage"];
export type VendorDetail = components["schemas"]["VendorDetail"];
export type VendorCreate = components["schemas"]["VendorCreate"];
export type VendorUpdate = components["schemas"]["VendorUpdate"];
export type DpiaStatus = components["schemas"]["DpiaStatus"];
export type DpiaRead = components["schemas"]["DpiaRead"];
export type DpiaPage = components["schemas"]["DpiaPage"];
export type DpiaDetail = components["schemas"]["DpiaDetail"];
export type DpiaCreate = components["schemas"]["DpiaCreate"];
export type DpiaUpdate = components["schemas"]["DpiaUpdate"];
// Step 15k: compliance operations (incidents, legal holds, trainings, calendar).
export type ComplianceOverview = components["schemas"]["ComplianceOverview"];
export type ComplianceIncidentType = components["schemas"]["IncidentType"];
export type ComplianceIncidentStatus = components["schemas"]["IncidentStatus"];
export type ComplianceSeverity = components["schemas"]["SeverityLevel"];
export type ComplianceClockState = ComplianceIncidentRead["clock_state"];
export type ComplianceIncidentRead = components["schemas"]["IncidentRead"];
export type ComplianceIncidentPage = components["schemas"]["IncidentPage"];
export type ComplianceIncidentDetail = components["schemas"]["IncidentDetail"];
export type ComplianceIncidentCreate = components["schemas"]["IncidentCreate"];
export type ComplianceIncidentUpdate = components["schemas"]["IncidentUpdate"];
export type HoldStatus = components["schemas"]["HoldStatus"];
export type HoldTargetType = components["schemas"]["HoldTargetType"];
export type HoldRequester = components["schemas"]["HoldRequester"];
export type LegalHoldRead = components["schemas"]["LegalHoldRead"];
export type LegalHoldPage = components["schemas"]["LegalHoldPage"];
export type LegalHoldDetail = components["schemas"]["LegalHoldDetail"];
export type LegalHoldCreate = components["schemas"]["LegalHoldCreate"];
export type TrainingStatus = components["schemas"]["TrainingStatus"];
export type TrainingRead = components["schemas"]["TrainingRead"];
export type TrainingPage = components["schemas"]["TrainingPage"];
export type TrainingCreate = components["schemas"]["TrainingCreate"];
export type TrainingUpdate = components["schemas"]["TrainingUpdate"];
export type CalendarStatus = components["schemas"]["CalendarStatus"];
export type CalendarItemType = components["schemas"]["CalendarItemType"];
export type CalendarItemRead = components["schemas"]["CalendarItemRead"];
export type CalendarPage = components["schemas"]["CalendarPage"];
export type CalendarItemCreate = components["schemas"]["CalendarItemCreate"];
export type CalendarItemUpdate = components["schemas"]["CalendarItemUpdate"];
// Step 15l: platform configuration and your own console preferences.
export type PlatformTeam = components["schemas"]["PlatformTeam"];
export type FlagStatus = components["schemas"]["FlagStatus"];
export type FlagKind = components["schemas"]["FlagKind"];
export type FlagEnvironment = components["schemas"]["FlagEnvironment"];
export type FeatureFlagRead = components["schemas"]["FeatureFlagRead"];
export type FeatureFlagPage = components["schemas"]["FeatureFlagPage"];
export type FeatureFlagDetail = components["schemas"]["FeatureFlagDetail"];
export type FeatureFlagCreate = components["schemas"]["FeatureFlagCreate"];
export type FeatureFlagUpdate = components["schemas"]["FeatureFlagUpdate"];
export type LimitScope = components["schemas"]["LimitScope"];
export type PlatformLimitRead = components["schemas"]["PlatformLimitRead"];
export type PlatformLimitPage = components["schemas"]["PlatformLimitPage"];
export type PlatformLimitDetail = components["schemas"]["PlatformLimitDetail"];
export type PlatformLimitCreate = components["schemas"]["PlatformLimitCreate"];
export type PlatformLimitUpdate = components["schemas"]["PlatformLimitUpdate"];
export type AdminPreferencesRead = components["schemas"]["AdminPreferencesRead"];
export type AdminPreferencesUpdate = components["schemas"]["AdminPreferencesUpdate"];
// Step 15m: integrations (providers, webhook endpoints) and system status.
export type IntegrationCategory = components["schemas"]["IntegrationCategory"];
export type ProviderStatus = components["schemas"]["ProviderStatus"];
export type RotationState = ProviderRead["rotation_state"];
export type ProviderRead = components["schemas"]["ProviderRead"];
export type ProviderPage = components["schemas"]["ProviderPage"];
export type ProviderDetail = components["schemas"]["ProviderDetail"];
export type ProviderCreate = components["schemas"]["ProviderCreate"];
export type ProviderUpdate = components["schemas"]["ProviderUpdate"];
export type SignatureScheme = components["schemas"]["SignatureScheme"];
export type WebhookStatus = components["schemas"]["WebhookStatus"];
export type WebhookRead = components["schemas"]["WebhookRead"];
export type WebhookPage = components["schemas"]["WebhookPage"];
export type WebhookDetail = components["schemas"]["WebhookDetail"];
export type WebhookCreate = components["schemas"]["WebhookCreate"];
export type WebhookUpdate = components["schemas"]["WebhookUpdate"];
export type ServiceStatus = components["schemas"]["ServiceStatus"];
export type SystemSeverity = components["schemas"]["SystemSeverity"];
export type SystemIncidentState = components["schemas"]["SystemIncidentState"];
export type SystemAlertState = components["schemas"]["AlertState"];
export type SystemSummary = components["schemas"]["SystemSummary"];
export type SystemServiceRead = components["schemas"]["ServiceRead"];
export type SystemServicePage = components["schemas"]["ServicePage"];
export type SystemServiceDetail = components["schemas"]["ServiceDetail"];
export type SystemServiceCreate = components["schemas"]["ServiceCreate"];
export type SystemServiceUpdate = components["schemas"]["ServiceUpdate"];
export type SystemServiceHealthUpdate = components["schemas"]["ServiceHealthUpdate"];
export type SystemIncidentRead = components["schemas"]["SystemIncidentRead"];
export type SystemIncidentPage = components["schemas"]["SystemIncidentPage"];
export type SystemIncidentDetail = components["schemas"]["SystemIncidentDetail"];
export type SystemIncidentCreate = components["schemas"]["SystemIncidentCreate"];
export type SystemIncidentUpdate = components["schemas"]["SystemIncidentUpdate"];
export type SystemAlertRead = components["schemas"]["SystemAlertRead"];
export type SystemAlertPage = components["schemas"]["SystemAlertPage"];
export type SystemAlertDetail = components["schemas"]["SystemAlertDetail"];
export type SystemAlertCreate = components["schemas"]["SystemAlertCreate"];
export type SystemAlertUpdate = components["schemas"]["SystemAlertUpdate"];
// Step 15n: opportunities (grants, programs), matching rules, fairness metrics.
export type OpportunityCategory = components["schemas"]["OpportunityCategory"];
export type OpportunityStatus = components["schemas"]["OpportunityStatus"];
export type VerificationSource = components["schemas"]["VerificationSource"];
export type OpportunityRead = components["schemas"]["OpportunityRead"];
export type OpportunityDetail = components["schemas"]["OpportunityDetail"];
export type OpportunityPage = components["schemas"]["OpportunityPage"];
export type OpportunityCounts = components["schemas"]["OpportunityCounts"];
export type OpportunityCreate = components["schemas"]["OpportunityCreate"];
export type OpportunityUpdate = components["schemas"]["OpportunityUpdate"];
export type MatchingSurface = components["schemas"]["MatchingSurface"];
export type MatchingRuleKind = components["schemas"]["MatchingRuleKind"];
export type MatchingRuleStatus = components["schemas"]["MatchingRuleStatus"];
export type MatchingRuleRead = components["schemas"]["MatchingRuleRead"];
export type MatchingRuleDetail = components["schemas"]["MatchingRuleDetail"];
export type MatchingRulePage = components["schemas"]["MatchingRulePage"];
export type MatchingRuleCreate = components["schemas"]["MatchingRuleCreate"];
export type MatchingRuleUpdate = components["schemas"]["MatchingRuleUpdate"];
export type MatchingCalibration = components["schemas"]["MatchingCalibration"];
export type MatchingCalibrationResult = components["schemas"]["MatchingCalibrationResult"];
export type FairnessStatus = components["schemas"]["FairnessStatus"];
export type FairnessUnit = components["schemas"]["FairnessUnit"];
export type FairnessMetricRead = components["schemas"]["FairnessMetricRead"];
export type FairnessMetricPage = components["schemas"]["FairnessMetricPage"];
export type FairnessMetricCreate = components["schemas"]["FairnessMetricCreate"];
// Step 15o: AI model registry and the human review queue.
export type AiFeature = components["schemas"]["AiFeature"];
export type AiModelStatus = components["schemas"]["AiModelStatus"];
export type AiModelRead = components["schemas"]["AiModelRead"];
export type AiModelPage = components["schemas"]["AiModelPage"];
export type AiModelCreate = components["schemas"]["AiModelCreate"];
export type AiModelUpdate = components["schemas"]["AiModelUpdate"];
export type AiReviewStatus = components["schemas"]["AiReviewStatus"];
export type AiReviewSource = components["schemas"]["AiReviewSource"];
export type AiReviewSubject = components["schemas"]["AiReviewSubject"];
export type AiReviewDecision = components["schemas"]["AiReviewDecision"];
export type AiReviewRead = components["schemas"]["AiReviewRead"];
export type AiReviewDetail = components["schemas"]["AiReviewDetail"];
export type AiReviewPage = components["schemas"]["AiReviewPage"];
export type AiReviewCreate = components["schemas"]["AiReviewCreate"];
export type AiReviewDecide = components["schemas"]["AiReviewDecide"];
export type AiReviewSubjectView = components["schemas"]["AiReviewSubjectView"];
export type AiQualityOverview = components["schemas"]["AiQualityOverview"];
// Step 15p: content library (announcements, rubrics, templates) with versions.
export type ContentType = components["schemas"]["ContentType"];
export type ContentStatus = components["schemas"]["ContentStatus"];
export type ContentAudience = components["schemas"]["ContentAudience"];
export type TemplateCategory = components["schemas"]["TemplateCategory"];
export type ContentItemRead = components["schemas"]["ContentItemRead"];
export type ContentItemDetail = components["schemas"]["ContentItemDetail"];
export type ContentItemPage = components["schemas"]["ContentItemPage"];
export type ContentItemCreate = components["schemas"]["ContentItemCreate"];
export type ContentItemUpdate = components["schemas"]["ContentItemUpdate"];
export type ContentVersionCreate = components["schemas"]["ContentVersionCreate"];
export type ContentVersionRead = components["schemas"]["ContentVersionRead"];
// Step 15q: admin dashboard, analytics and notifications (read-only totals).
export type AdminDashboard = components["schemas"]["AdminDashboard"];
export type AdminQueueCard = components["schemas"]["AdminQueueCard"];
export type AdminQueueKey = components["schemas"]["AdminQueueKey"];
export type AdminNextUpItem = components["schemas"]["AdminNextUpItem"];
export type AdminActivityItem = components["schemas"]["AdminActivityItem"];
export type AdminRoleShare = components["schemas"]["AdminRoleShare"];
export type AdminAnalytics = components["schemas"]["AdminAnalytics"];
export type AdminAnalyticsRange = components["schemas"]["AdminAnalyticsRange"];
export type AdminAnalyticsSection = components["schemas"]["AdminAnalyticsSection"];
export type AdminSectionMetric = components["schemas"]["AdminSectionMetric"];
export type AdminFunnelRow = components["schemas"]["AdminFunnelRow"];
export type AdminNotification = components["schemas"]["AdminNotification"];
export type AdminNotificationPage = components["schemas"]["AdminNotificationPage"];
export type AdminNotificationTab = components["schemas"]["AdminNotificationTab"];

// Step 10a-10d community (spaces, posts, comments, reactions/bookmarks).
export type CommunitySpaceRead = components["schemas"]["SpaceRead"];
export type CommunitySpaceListOut = components["schemas"]["SpaceListOut"];
export type CommunityModeratorsOut = components["schemas"]["SpaceModeratorsOut"];
export type CommunityAuthorRead = components["schemas"]["AuthorRead"];
export type CommunityPostCreate = components["schemas"]["PostCreate"] & {
  is_draft?: boolean;
};
export type CommunityPostUpdate = components["schemas"]["PostUpdate"];
export type CommunityPostRead = components["schemas"]["PostRead"] & {
  participant_count?: number;
  is_joined?: boolean;
};
export type CommunityParticipantRead = {
  user: components["schemas"]["AuthorRead"];
  joined_at: string;
};
export type CommunityParticipantPage = {
  items: CommunityParticipantRead[];
  next_cursor: string | null;
  has_more: boolean;
};
export type CommunityNotificationRead = {
  id: string;
  post_id: string;
  comment_id?: string | null;
  kind: string;
  title: string;
  body: string;
  unread: boolean;
  created_at: string;
};
export type CommunityNotificationPage = {
  items: CommunityNotificationRead[];
  unread_count: number;
  next_cursor: string | null;
  has_more: boolean;
};
export type CommunityCommentCreate = components["schemas"]["CommentCreate"];
export type CommunityCommentUpdate = components["schemas"]["CommentUpdate"];
export type CommunityCommentRead = components["schemas"]["CommentRead"];
export type CommunityCommentPage = components["schemas"]["CommentPage"];
export type CommunityBookmarkPage = components["schemas"]["BookmarkPage"];
export type CommunityPostType = components["schemas"]["PostType"];
export type CommunityVoteKind = components["schemas"]["VoteKindParam"];

// Step 10e-10h community (feed, polls, compose scan, reports, moderation).
export type CommunityFeedPage = components["schemas"]["FeedPage"];
export type CommunityFeedTab = "for-you" | "following" | "unanswered" | "top";
export type CommunityTrendingTagsOut = components["schemas"]["TrendingTagsOut"];
export type CommunityMyStats = components["schemas"]["MyCommunityStatsOut"];
export type CommunityPollRead = components["schemas"]["PollRead"];
export type CommunityScanRequest = components["schemas"]["ScanRequest"];
export type CommunityScanResult = components["schemas"]["ScanResultRead"];
export type CommunityReportedPage = components["schemas"]["ReportedPage"];
export type CommunityReportedItem = components["schemas"]["ReportedItemRead"];
export type UserReportCreate = components["schemas"]["ReportCreate"];
export type UserReportReceipt = components["schemas"]["ReportReceipt"];
export type UserReportPage = components["schemas"]["ReportPage"];
// Step 10i AMAs.
export type CommunityAmaRead = components["schemas"]["AmaRead"];
export type CommunityAmaPage = components["schemas"]["AmaPage"];
// Step 10j/10k events and registrations.
export type EventRead = components["schemas"]["EventRead"];
export type EventPage = components["schemas"]["EventPage"];
export type EventMyRegistrationPage = components["schemas"]["MyRegistrationPage"];
export type EventRegistrationPage = components["schemas"]["RegistrationPage"];
// Community user profiles (posts, followers, following).
export type CommunityProfileRead = components["schemas"]["CommunityProfileRead"];
export type CommunityFollowPage = components["schemas"]["FollowPage"];
export type CommunityProfilePostPage = components["schemas"]["ProfilePostPage"];

/** Query for GET /events. */
export interface EventListQuery {
  limit?: number;
  cursor?: string;
  format?: components["schemas"]["EventFormat"];
  access?: components["schemas"]["EventAccess"];
  focus?: string;
  q?: string;
  mine?: "hosting";
}

/** Query for GET /admin/users. */
export interface AdminUserQuery {
  q?: string;
  role?: components["schemas"]["UserRole"];
  status?: AccountStatus;
  verification?: ReviewState;
  is_admin?: boolean;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/organizations. */
export interface AdminOrgQuery {
  q?: string;
  type?: components["schemas"]["OrgType"];
  status?: AccountStatus;
  verified?: boolean;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/verifications. */
export interface AdminVerificationQuery {
  status?: VerificationStatus;
  verification_type?: VerificationType;
  subject_kind?: "user" | "organization";
  category?: "startup" | "mentor" | "investor" | "employer";
  risk?: VerificationRisk;
  q?: string;
  sla_breached?: boolean;
  expiring_within_days?: number;
  sort?: "submitted_desc" | "sla_asc" | "expires_asc";
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/moderation/cases. */
export interface AdminCaseQuery {
  status?: ModerationCaseStatus;
  active_only?: boolean;
  severity?: ModerationSeverity;
  priority?: ModerationPriority;
  case_type?: AdminCaseListItem["case_type"];
  source?: AdminCaseListItem["source"];
  subject_type?: ModerationTarget;
  assigned?: "me" | "unassigned";
  assignee_id?: string;
  sla?: SlaState;
  q?: string;
  sort?: "created_desc" | "sla_asc" | "severity_desc";
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/reports. */
export interface AdminReportQuery {
  status?: ModerationCaseStatus;
  category?: ReportCategory;
  severity?: ModerationSeverity;
  target_type?: ModerationTarget;
  case_id?: string;
  q?: string;
  sort?: "created_desc" | "severity_desc";
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/appeals (Step 15f). */
export interface AdminAppealQuery {
  status?: ModerationCaseStatus;
  outcome?: AppealOutcome;
  priority?: ModerationPriority;
  assigned?: "me" | "unassigned";
  q?: string;
  sort?: "created_desc" | "created_asc" | "priority_desc";
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/disputes (Step 15f). */
export interface AdminDisputeQuery {
  status?: ModerationCaseStatus;
  context_type?: DisputeContext;
  party_id?: string;
  assigned?: "me" | "unassigned";
  q?: string;
  sort?: "created_desc" | "created_asc" | "deadline_asc" | "amount_desc";
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/policies (Step 15g). */
export interface AdminPolicyQuery {
  status?: PolicyStatus;
  severity?: ModerationSeverity;
  category?: string;
  surface?: PolicySurface;
  q?: string;
  sort?: "updated_desc" | "title_asc" | "severity_desc";
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/policy-rules (Step 15g). */
export interface AdminRuleQuery {
  policy_id?: string;
  state?: RuleState;
  rule_type?: RuleType;
  surface?: PolicySurface;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/blocklists (Step 15g). */
export interface AdminBlocklistQuery {
  category?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/fraud-detections (Step 15g). */
export interface AdminDetectionQuery {
  status?: DetectionStatus;
  open_only?: boolean;
  threat_type?: ThreatType;
  min_score?: number;
  target_id?: string;
  q?: string;
  sort?: "risk_desc" | "detected_desc";
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/security-alerts (Step 15g). */
export interface AdminAlertQuery {
  status?: AlertStatus;
  active_only?: boolean;
  severity?: ModerationSeverity;
  alert_type?: AlertType;
  user_id?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /help/articles (Step 15h; public, published only). */
export interface HelpArticleQuery {
  q?: string;
  topic?: string;
  audience?: components["schemas"]["UserRole"];
  limit?: number;
  offset?: number;
}

/** Query for GET /support/tickets (Step 15h; my own tickets). */
export interface MyTicketQuery {
  status?: TicketStatus;
  open_only?: boolean;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/support/tickets (Step 15h). */
export interface AdminTicketQuery {
  status?: TicketStatus;
  open_only?: boolean;
  priority?: TicketPriority;
  category_id?: string;
  sla?: TicketSlaState;
  assigned?: "me" | "unassigned";
  requester_id?: string;
  q?: string;
  sort?: "sla_asc" | "created_desc" | "updated_desc" | "priority_desc";
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/help/articles (Step 15h). */
export interface AdminHelpArticleQuery {
  status?: HelpArticleStatus;
  internal?: boolean;
  audience?: components["schemas"]["UserRole"];
  topic?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/data-requests (Step 15i). */
export interface AdminDataRequestQuery {
  status?: DataRequestStatus;
  open_only?: boolean;
  overdue?: boolean;
  request_type?: DataRequestType;
  kind?: "rights" | "authority";
  assigned?: "me" | "unassigned";
  data_subject_id?: string;
  q?: string;
  sort?: "due_asc" | "received_desc" | "priority_desc";
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/consents (Step 15i). */
export interface AdminConsentQuery {
  status?: ConsentStatus;
  key?: string;
  language?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/compliance/processing-records (Step 15j). */
export interface ProcessingRecordQuery {
  status?: ProcessingStatus;
  legal_basis?: LegalBasis;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/compliance/vendors (Step 15j). */
export interface VendorQuery {
  status?: VendorStatus;
  risk_tier?: ComplianceRiskTier;
  terms_state?: "none" | "current" | "expiring" | "expired";
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/compliance/dpias (Step 15j). */
export interface DpiaQuery {
  status?: DpiaStatus;
  risk_level?: ComplianceRiskTier;
  review_overdue?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/compliance/incidents (Step 15k). */
export interface ComplianceIncidentQuery {
  status?: ComplianceIncidentStatus;
  severity?: ComplianceSeverity;
  incident_type?: ComplianceIncidentType;
  clock_state?: ComplianceClockState;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/compliance/legal-holds (Step 15k). */
export interface LegalHoldQuery {
  status?: HoldStatus;
  target_type?: HoldTargetType;
  target_id?: string;
  requested_by?: HoldRequester;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/compliance/trainings (Step 15k). */
export interface TrainingQuery {
  status?: TrainingStatus;
  below_target?: boolean;
  renewal_overdue?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/compliance/calendar (Step 15k; dates are YYYY-MM-DD, inclusive). */
export interface CalendarQuery {
  status?: CalendarStatus;
  item_type?: CalendarItemType;
  owner_id?: string;
  overdue?: boolean;
  due_from?: string;
  due_to?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/config/flags (Step 15l). */
export interface FeatureFlagQuery {
  status?: FlagStatus;
  owner_team?: PlatformTeam;
  flag_type?: FlagKind;
  environment?: FlagEnvironment;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/config/limits (Step 15l). */
export interface PlatformLimitQuery {
  scope?: LimitScope;
  owner_team?: PlatformTeam;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/integrations/providers (Step 15m). */
export interface ProviderQuery {
  status?: ProviderStatus;
  category?: IntegrationCategory;
  rotation_state?: RotationState;
  fallback_enabled?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/integrations/webhooks (Step 15m). */
export interface WebhookQuery {
  provider_id?: string;
  status?: WebhookStatus;
  signature_scheme?: SignatureScheme;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/system/services (Step 15m). */
export interface SystemServiceQuery {
  status?: ServiceStatus;
  tier?: number;
  owner?: PlatformTeam;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/system/incidents (Step 15m; `open` = every unresolved state). */
export interface SystemIncidentQuery {
  state?: SystemIncidentState;
  severity?: SystemSeverity;
  open?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/opportunities (Step 15n; `expired` = the deadline has passed). */
export interface OpportunityQuery {
  status?: OpportunityStatus;
  category?: OpportunityCategory;
  verification_source?: VerificationSource;
  stage?: StartupStage;
  expired?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/matching/rules (Step 15n). */
export interface MatchingRuleQuery {
  surface?: MatchingSurface;
  status?: MatchingRuleStatus;
  kind?: MatchingRuleKind;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/matching/fairness-metrics (Step 15n; `latest` ignores paging). */
export interface FairnessMetricQuery {
  metric_key?: string;
  surface?: MatchingSurface;
  status?: FairnessStatus;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/ai-quality/reviews (Step 15o; sorted by SLA deadline). */
export interface AiReviewQuery {
  status?: AiReviewStatus;
  feature?: AiFeature;
  source?: AiReviewSource;
  subject_type?: AiReviewSubject;
  overdue?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/ai-quality/models (Step 15o). */
export interface AiModelQuery {
  feature?: AiFeature;
  status?: AiModelStatus;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/content (Step 15p; `type` is the content type). */
export interface ContentQuery {
  type?: ContentType;
  status?: ContentStatus;
  audience?: ContentAudience;
  category?: TemplateCategory;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/system/alerts (Step 15m; `open` = firing or acknowledged). */
export interface SystemAlertQuery {
  state?: SystemAlertState;
  severity?: SystemSeverity;
  service_id?: string;
  incident_id?: string;
  open?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}

/** Query for GET /admin/audit/events (``from``/``to`` are ISO 8601). */
export interface AuditEventQuery {
  from?: string;
  to?: string;
  category?: AuditCategory;
  outcome?: AuditOutcome;
  actor_id?: string;
  target_type?: string;
  target_id?: string;
  org_id?: string;
  q?: string;
  limit?: number;
  offset?: number;
}
// The per-org item shape repeats the global criterion plus this org's state.
export type ReadinessItem =
  components["schemas"]["app__schemas__readiness__ReadinessRead"];
// Step 5i/5j: stage summary, exit criteria and stage tools.
export type StageChange = components["schemas"]["StageChange"];
export type StageSummary = components["schemas"]["StageSummary"];
export type StageHistoryRead = components["schemas"]["StageHistoryRead"];
export type StageHistoryPage = components["schemas"]["StageHistoryPage"];
export type StageCriteriaBoard = components["schemas"]["StageCriteriaBoard"];
export type StageToolRead = components["schemas"]["StageToolRead"];
export type StageToolBoard = components["schemas"]["StageToolBoard"];
export type StageToolUpdate = components["schemas"]["StageToolUpdate"];
export type ToolStatus = components["schemas"]["ToolStatus"];

export type MetricKey = components["schemas"]["MetricKey"];
export type MetricSource = components["schemas"]["MetricSource"];
export type MetricUpsert = components["schemas"]["MetricUpsert"];
export type MetricRead = components["schemas"]["MetricRead"];
export type MetricPoint = components["schemas"]["MetricPoint"];
export type MetricHistory = components["schemas"]["MetricHistory"];
export type MetricPage = components["schemas"]["MetricPage"];
export type MetricLatestRead = components["schemas"]["MetricLatestRead"];

// --- Steps 5k / 5l: analytics Business tab and Market tab -----------------
export type BusinessAnalytics = components["schemas"]["BusinessAnalytics"];
export type BusinessKpi = components["schemas"]["BusinessKpi"];
export type BusinessCompleteness = components["schemas"]["BusinessCompleteness"];
export type CalculatedValue = components["schemas"]["CalculatedValue"];
export type FunnelStep = components["schemas"]["FunnelStep"];
export type RetentionBlock = components["schemas"]["RetentionBlock"];
export type SourceUsage = components["schemas"]["SourceUsage"];

export type MarketMetric = components["schemas"]["MarketMetric"];
export type MarketScenario = components["schemas"]["MarketScenario"];
export type MarketUnit = components["schemas"]["MarketUnit"];
export type MarketSourceType = components["schemas"]["MarketSourceType"];
export type Confidence = components["schemas"]["Confidence"];
export type CompetitorType = components["schemas"]["CompetitorType"];

export type MarketSizeRead = components["schemas"]["MarketSizeRead"];
export type MarketSizeBoard = components["schemas"]["MarketSizeBoard"];
export type MarketSizeUpsert = components["schemas"]["MarketSizeUpsert"];
export type CompetitorRead = components["schemas"]["CompetitorRead"];
export type CompetitorPage = components["schemas"]["CompetitorPage"];
export type CompetitorCreate = components["schemas"]["CompetitorCreate"];
export type CompetitorUpdate = components["schemas"]["CompetitorUpdate"];
// Step 5d: task labels and comments.
export type TaskLabelRead = components["schemas"]["TaskLabelRead"];
export type TaskLabelPage = components["schemas"]["TaskLabelPage"];
export type TaskLabelCreate = components["schemas"]["TaskLabelCreate"];
export type TaskLabelUpdate = components["schemas"]["TaskLabelUpdate"];
export type TaskLabelSet = components["schemas"]["TaskLabelSet"];
export type TaskCommentRead = components["schemas"]["TaskCommentRead"];
export type TaskCommentPage = components["schemas"]["TaskCommentPage"];
export type TaskCommentCreate = components["schemas"]["TaskCommentCreate"];
export type TaskCommentUpdate = components["schemas"]["TaskCommentUpdate"];
// Step 5g: the one read-only dashboard payload (schema regenerated:
// the startup-side DashboardSummary is module-qualified to disambiguate
// it from the 9l investor-workspace one).
export type DashboardSummary =
  components["schemas"]["app__schemas__dashboard__DashboardSummary"];
// Step 8a: the read-only mentor directory.
export type MentorDirectoryItem = components["schemas"]["MentorDirectoryItem"];
export type MentorDirectoryDetail = components["schemas"]["MentorDirectoryDetail"];
export type MentorDirectoryPage = components["schemas"]["MentorDirectoryPage"];
export type MentorSuggestionItem = components["schemas"]["MentorSuggestionItem"];
export type MentorSuggestionPage = components["schemas"]["MentorSuggestionPage"];
// Step 5h discovery read, reused by the mentor Discover page (Step 8b).
export type StartupDiscoveryItem = components["schemas"]["StartupDiscoveryItem"];
export type StartupDiscoveryPage = components["schemas"]["StartupDiscoveryPage"];
export type StartupDiscoveryDetail = {
  id: string;
  slug: string;
  name: string;
  logo_url?: string | null;
  tagline?: string | null;
  stage?: StartupStage | null;
  sector?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  founded_year?: number | null;
  website?: string | null;
  mentor_verified: boolean;
  readiness_score?: number | null;
  summary?: string | null;
  business_model?: string | null;
  problem?: string | null;
  solution?: string | null;
  market?: string | null;
  traction_summary?: string | null;
  ecosystem_goals?: string[];
  demo_url?: string | null;
  pitch_deck_url?: string | null;
  existing_mentorship_id?: string | null;
  existing_mentorship_status?: string | null;
  is_member?: boolean;
};

// --- Steps 8b / 8c / 8d: mentorships, availability, sessions --------------
export type MentorshipStatus = components["schemas"]["MentorshipStatus"];
export type MentorshipParticipant = components["schemas"]["MentorshipParticipant"];
export type MentorshipRead = components["schemas"]["MentorshipRead"];
export type MentorshipPage = components["schemas"]["MentorshipPage"];
export type MentorshipCreate = Omit<components["schemas"]["MentorshipCreate"], "mentor_id"> & {
  mentor_id?: string;
  mentor_handle?: string;
};
export type MentorshipUpdate = components["schemas"]["MentorshipUpdate"];
export type MentorshipEnd = components["schemas"]["MentorshipEnd"];
export type MentorshipStateChange = components["schemas"]["MentorshipStateChange"];
export type AvailabilitySlotIn = components["schemas"]["AvailabilitySlotIn"];
export type AvailabilitySlotRead = components["schemas"]["AvailabilitySlotRead"];
export type AvailabilityWeekIn = components["schemas"]["AvailabilityWeekIn"];
export type AvailabilityWeekRead = components["schemas"]["AvailabilityWeekRead"];
export type BookableSlot = components["schemas"]["BookableSlot"];
export type BookableSlotsRead = components["schemas"]["BookableSlotsRead"];
export type SessionStatus = components["schemas"]["SessionStatus"];
export type SessionAttendeeIn = components["schemas"]["SessionAttendeeIn"];
export type SessionAttendeeRead = components["schemas"]["SessionAttendeeRead"];
export type SessionCreate = components["schemas"]["SessionCreate"];
export type SessionReschedule = components["schemas"]["SessionReschedule"];
export type SessionCancel = components["schemas"]["SessionCancel"];
export type SessionComplete = components["schemas"]["SessionComplete"];
export type SessionNoShow = components["schemas"]["SessionNoShow"];
export type SessionRead = components["schemas"]["SessionRead"];
export type SessionPage = components["schemas"]["SessionPage"];

// Step 8e: mentor deliverables.
export type DeliverableStatus = components["schemas"]["DeliverableStatus"];
export type DeliverableCreate = components["schemas"]["DeliverableCreate"];
export type DeliverableUpdate = components["schemas"]["DeliverableUpdate"];
export type DeliverableRead = components["schemas"]["DeliverableRead"];
export type DeliverablePage = components["schemas"]["DeliverablePage"];

// Step 8h: the mentor's own earnings.
export type EarningStatus = components["schemas"]["EarningStatus"];
export type EarningRead = components["schemas"]["EarningRead"];
export type EarningPage = components["schemas"]["EarningPage"];
export type EarningSummary = components["schemas"]["EarningSummary"];

// Step 9a: startup funding rounds. Money fields are decimal strings (the
// backend serialises NUMERIC as strings); `committed_amount` is server-only
// in 9a (starts at 0, only 9i/9j write it) and `status` changes only through
// the transition endpoint, so neither appears on the Create/Update inputs.
export type FundingRoundType = components["schemas"]["FundingRoundType"];
export type RoundStatus = components["schemas"]["RoundStatus"];
export type InstrumentType = components["schemas"]["InstrumentType"];
export type FundingRoundCreate = components["schemas"]["FundingRoundCreate"];
export type FundingRoundUpdate = components["schemas"]["FundingRoundUpdate"];
export type FundingRoundRead = components["schemas"]["FundingRoundRead"];
export type FundingRoundPage = components["schemas"]["FundingRoundPage"];
export type FundingRoundSummary = components["schemas"]["FundingRoundSummary"];
export type StatusTransition = components["schemas"]["StatusTransition"];

// --- Step 9b: investor directory (startup view) -------------------------
export type InvestorDirectoryItem = components["schemas"]["InvestorDirectoryItem"];
export type InvestorDirectoryDetail = components["schemas"]["InvestorDirectoryDetail"];
export type InvestorDirectoryPage = components["schemas"]["InvestorDirectoryPage"];
export type InvestorDirectorySummary = components["schemas"]["InvestorDirectorySummary"];
export type InvestorDirectoryFacets = components["schemas"]["InvestorDirectoryFacets"];
export type InvestorType = components["schemas"]["InvestorType"];

/** Whitelisted filters for `investorDirectory.list` (Step 9b). */
export type InvestorDirectoryListQuery = {
  q?: string;
  investor_type?: InvestorType;
  sector?: string;
  stage_focus?: StartupStage;
  ticket_min?: number;
  ticket_max?: number;
  location?: string;
  verified_only?: boolean;
  sort?: "name" | "recent";
  limit?: number;
  offset?: number;
};

// --- Step 9c: startup discovery (investor view) --------------------------
export type InvestorStartupItem = components["schemas"]["InvestorStartupItem"];
export type InvestorStartupDetail = components["schemas"]["InvestorStartupDetail"];
export type InvestorStartupPage = components["schemas"]["InvestorStartupPage"];
export type InvestorStartupFilters = components["schemas"]["InvestorStartupFilters"];
export type InvestorRoundItem = components["schemas"]["InvestorRoundItem"];
export type InvestorRoundPage = components["schemas"]["InvestorRoundPage"];

/** Whitelisted filters for `investorDiscovery.list` (Step 9c). */
export type InvestorStartupListQuery = {
  sort?: "recent" | "name" | "stage" | "readiness";
  order?: "asc" | "desc";
  stage?: StartupStage;
  sector?: string;
  city?: string;
  q?: string;
  raise_min?: number;
  raise_max?: number;
  investment_ready_only?: boolean;
  limit?: number;
  offset?: number;
};

// --- Step 9d: preferences, saved searches, shortlist ---------------------
export type InvestorPreferenceRead = components["schemas"]["InvestorPreferenceRead"];
export type InvestorPreferenceUpdate = components["schemas"]["InvestorPreferenceUpdate"];
export type SavedSearchRead = components["schemas"]["SavedSearchRead"];
export type SavedSearchCreate = components["schemas"]["SavedSearchCreate"];
export type SavedSearchUpdate = components["schemas"]["SavedSearchUpdate"];
export type ShortlistEntryRead = components["schemas"]["ShortlistEntryRead"];
export type ShortlistEntryCreate = components["schemas"]["ShortlistEntryCreate"];
export type ShortlistEntryUpdate = components["schemas"]["ShortlistEntryUpdate"];
export type ShortlistStatus = components["schemas"]["ShortlistStatus"];

// --- Step 9e: investor pipeline (deals) ----------------------------------
export type PipelineStage = components["schemas"]["PipelineStage"];
export type InvestorDealRead = components["schemas"]["InvestorDealRead"];
export type InvestorDealCreate = components["schemas"]["InvestorDealCreate"];
export type InvestorDealUpdate = components["schemas"]["InvestorDealUpdate"];
export type InvestorDealPage = components["schemas"]["InvestorDealPage"];
export type InvestorDealSummary = components["schemas"]["InvestorDealSummary"];
export type InvestorDealHistoryItem = components["schemas"]["InvestorDealHistoryItem"];
export type InvestorDealHistoryPage = components["schemas"]["InvestorDealHistoryPage"];
export type StartupInvestorDealRead = components["schemas"]["StartupInvestorDealRead"];
export type StartupInvestorDealPage = components["schemas"]["StartupInvestorDealPage"];

/** Whitelisted filters for `investorDeals.list` (Step 9e). */
export type InvestorDealListQuery = {
  stage?: PipelineStage;
  q?: string;
  limit?: number;
  offset?: number;
};

/** Whitelisted filters for `startupInvestorDeals.list` (Step 9e). */
export type StartupInvestorDealListQuery = {
  limit?: number;
  offset?: number;
};

// --- Step 7a: organization job management -------------------------------
export type JobCreate = components["schemas"]["JobCreate"];
export type JobUpdate = components["schemas"]["JobUpdate"];
export type JobRead = components["schemas"]["JobRead"];
export type JobPage = components["schemas"]["JobPage"];
export type JobSummary = components["schemas"]["JobSummary"];
type JobQuery = NonNullable<operations["list_jobs_api_v1_organizations__org_id__jobs_get"]["parameters"]["query"]>;
export type JobListQuery = { [K in keyof JobQuery]?: Exclude<JobQuery[K], null> };

// --- Step 9f: engagement (investor requests + meetings) ------------------
export type RequestStatus = components["schemas"]["RequestStatus"];
export type EngagementRequestRead = components["schemas"]["EngagementRequestRead"];
export type EngagementRequestCreate = components["schemas"]["EngagementRequestCreate"];
export type EngagementRequestUpdate = components["schemas"]["EngagementRequestUpdate"];
export type EngagementRequestPage = components["schemas"]["EngagementRequestPage"];
export type EngagementRequestStartupRead = components["schemas"]["EngagementRequestStartupRead"];
export type EngagementRequestStartupPage = components["schemas"]["EngagementRequestStartupPage"];
export type EngagementRequestRespond = components["schemas"]["EngagementRequestRespond"];
export type MeetingRead = components["schemas"]["MeetingRead"];
export type MeetingCreate = components["schemas"]["MeetingCreate"];
export type MeetingUpdate = components["schemas"]["MeetingUpdate"];
export type MeetingStatus = components["schemas"]["MeetingStatus"];
export type MeetingStatusUpdate = components["schemas"]["MeetingStatusUpdate"];
export type MeetingPage = components["schemas"]["MeetingPage"];

/** Whitelisted filters for `engagement.listRequests` / `engagement.listMeetings` (Step 9f). */
export type EngagementListQuery = {
  status?: RequestStatus | MeetingStatus;
  limit?: number;
  offset?: number;
};

// --- Step 9i: offers --------------------------------------------------------
export type OfferStatus = components["schemas"]["OfferStatus"];
export type InvestorOfferRead = components["schemas"]["InvestorOfferRead"];
export type InvestorOfferCreate = components["schemas"]["InvestorOfferCreate"];
export type InvestorOfferUpdate = components["schemas"]["InvestorOfferUpdate"];
export type InvestorOfferCounter = components["schemas"]["InvestorOfferCounter"];
export type InvestorOfferPage = components["schemas"]["InvestorOfferPage"];
export type OfferVersionItem = components["schemas"]["OfferVersionItem"];
export type OfferHistoryPage = components["schemas"]["OfferHistoryPage"];
export type StartupOfferRead = components["schemas"]["StartupOfferRead"];
export type StartupOfferPage = components["schemas"]["StartupOfferPage"];

/** Whitelisted filters for `offers.list` (Step 9i). */
export type OfferListQuery = {
  status?: OfferStatus;
  limit?: number;
  offset?: number;
};

export type StartupOfferListQuery = {
  round_id?: string;
  limit?: number;
  offset?: number;
};

// --- Step 9j: commitments + portfolio --------------------------------------
export type CommitmentStatus = components["schemas"]["CommitmentStatus"];
export type CommitmentRead = components["schemas"]["CommitmentRead"];
export type CommitmentCreate = components["schemas"]["CommitmentCreate"];
export type CommitmentUpdate = components["schemas"]["CommitmentUpdate"];
export type CommitmentStatusUpdate = components["schemas"]["CommitmentStatusUpdate"];
export type CommitmentPage = components["schemas"]["CommitmentPage"];
export type HoldingRead = components["schemas"]["HoldingRead"];
export type HoldingCreate = components["schemas"]["HoldingCreate"];
export type HoldingUpdate = components["schemas"]["HoldingUpdate"];
export type HoldingStatusUpdate = components["schemas"]["HoldingStatusUpdate"];
export type HoldingPage = components["schemas"]["HoldingPage"];

/** Whitelisted filters for `commitments.list` (Step 9j). */
export type CommitmentListQuery = {
  status?: CommitmentStatus;
  limit?: number;
  offset?: number;
};

// --- Step 9k: diligence ----------------------------------------------------
export type DiligenceChecklistRead = components["schemas"]["DiligenceChecklistRead"];
export type DiligenceChecklistCreate = components["schemas"]["DiligenceChecklistCreate"];
export type DiligenceChecklistUpdate = components["schemas"]["DiligenceChecklistUpdate"];
export type DiligenceChecklistPage = components["schemas"]["DiligenceChecklistPage"];
export type DiligenceItemRead = components["schemas"]["DiligenceItemRead"];
export type DiligenceItemCreate = components["schemas"]["DiligenceItemCreate"];
export type DiligenceItemUpdate = components["schemas"]["DiligenceItemUpdate"];
export type DiligenceItemPage = components["schemas"]["DiligenceItemPage"];
export type DiligenceItemType = components["schemas"]["DiligenceItemType"];

// --- Step 9l: investor workspace (dashboard / insights / activity) --------
export type InvestorDashboardSummary =
  components["schemas"]["app__schemas__investor_workspace__DashboardSummary"];
export type NeedsReplyItem = components["schemas"]["NeedsReplyItem"];
export type UpcomingMeetingItem = components["schemas"]["UpcomingMeetingItem"];
export type InsightsResponse = components["schemas"]["InsightsResponse"];
export type MonthlyCount = components["schemas"]["MonthlyCount"];
export type YourFunnelStats = components["schemas"]["YourFunnelStats"];
export type ActivityEventRead = components["schemas"]["ActivityEventRead"];
export type ActivityPage = components["schemas"]["app__schemas__investor_workspace__ActivityPage"];
export type ActivityStats = components["schemas"]["ActivityStats"];
export type DailyCount = components["schemas"]["DailyCount"];

// --- Step 9m: startup investor hub (read-only aggregates) ------------------
export type InvestorHubSummary = components["schemas"]["InvestorHubSummary"];
export type RoundProgress = components["schemas"]["RoundProgress"];
export type RoundProgressPage = components["schemas"]["RoundProgressPage"];
export type HubNeedsReplyItem = components["schemas"]["HubNeedsReplyItem"];
export type HubUpcomingMeetingItem = components["schemas"]["HubUpcomingMeetingItem"];

/** Whitelisted filters for `startups.discover` (Step 5h). */
export type StartupDiscoveryQuery = {
  limit?: number;
  offset?: number;
  sort?: "recent" | "name" | "stage";
  order?: "asc" | "desc";
  stage?: StartupStage;
  sector?: string;
  city?: string;
  q?: string;
};

/** Whitelisted filters for `mentorships.list` (Step 8b). */
export type MentorshipListQuery = {
  side?: "mentor" | "startup";
  status?: MentorshipStatus;
  org_id?: string;
  limit?: number;
  offset?: number;
};

/** Whitelisted filters for `metrics.list` (`period_from`/`period_to` inclusive). */
export type MetricListQuery = {
  metric_key?: MetricKey;
  period_from?: string;
  period_to?: string;
  limit?: number;
  offset?: number;
};

/** Whitelisted filters/sort shared by `tasks.list` and `tasks.listAll`. */
export type TaskListQuery = {
  sort?: "display_order" | "created_at" | "due_on";
  order?: "asc" | "desc";
  assignee_id?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  milestone_id?: string;
  due_this_week?: boolean;
  assigned_to_me?: boolean;
  /** Step 5d: only tasks carrying this label. */
  label_id?: string;
};

/** Whitelisted filters for `deliverables.list` (Step 8e, all server-side). */
export type DeliverableListQuery = {
  status?: DeliverableStatus;
  overdue_only?: boolean;
  limit?: number;
  offset?: number;
};

/** Whitelisted filters for `earnings.list` (Step 8h). */
export type EarningListQuery = {
  status?: EarningStatus;
  limit?: number;
  offset?: number;
};

/** Whitelisted filters/sort for `fundingRounds.list` (Step 9a). */
export type FundingRoundListQuery = {
  status?: RoundStatus;
  sort?: "created_at" | "closes_on" | "name";
  limit?: number;
  offset?: number;
};

/** Whitelisted filters/sorts for `mentors.list` (Step 8a). */
export type MentorListQuery = {
  limit?: number;
  offset?: number;
  sort?: "relevance" | "rating" | "price" | "experience";
  order?: "asc" | "desc";
  expertise?: string;
  sector?: string;
  language?: string;
  verified_only?: boolean;
  accepting_only?: boolean;
  free_only?: boolean;
  max_fee?: number;
  q?: string;
};

// Steps 8i/8j: reviews and workspace summaries.
export type ReviewCreate = components["schemas"]["ReviewCreate"];
export type ReviewRead = components["schemas"]["ReviewRead"];
export type MentorReviewPage = components["schemas"]["MentorReviewPage"];
export type PublicReviewPage = components["schemas"]["PublicReviewPage"];
export type WorkspaceRead = components["schemas"]["WorkspaceRead"];
export type MentorDashboardRead = components["schemas"]["MentorDashboardRead"];
export type ImpactRead = components["schemas"]["ImpactRead"];
export type StartupMentorshipOverview = components["schemas"]["StartupMentorshipOverview"];
export type ScopedReadinessBoard = components["schemas"]["ScopedReadinessBoard"];

// Step 8g: mentor agreements (one row per version).
export type AgreementRead = components["schemas"]["AgreementRead"];
export type AgreementDetail = components["schemas"]["AgreementDetail"];
export type AgreementPage = components["schemas"]["AgreementPage"];
export type AgreementCreate = components["schemas"]["AgreementCreate"];
export type AgreementUpdate = components["schemas"]["AgreementUpdate"];
export type AgreementSummary = components["schemas"]["AgreementSummary"];
export type AgreementStatus = components["schemas"]["AgreementStatus"];
export type AgreementType = components["schemas"]["AgreementType"];
export type AgreementCadence = components["schemas"]["AgreementCadence"];
export type MentorAgreementQuery = {
  status?: AgreementStatus;
  awaiting_me?: boolean;
  proposed_by_me?: boolean;
  limit?: number;
  offset?: number;
};

// Step 4: generated contracts; no parallel HTTP/auth client.
export type FileRead = components["schemas"]["FileRead"];
export type FilePage = components["schemas"]["FilePage"];
export type FileKind = components["schemas"]["FileKind"];
export type FileUploadCreate = components["schemas"]["FileUploadCreate"];
export type FileUploadRead = components["schemas"]["FileUploadRead"];
export type FileDownloadRead = components["schemas"]["FileDownloadRead"];

export const FILE_ACCEPT: Record<FileKind, string> = {
  logo: ".png,.jpg,.jpeg,.webp", image: ".png,.jpg,.jpeg,.webp",
  resume: ".pdf,.docx", pitch_deck: ".pdf,.pptx", financial_model: ".pdf,.xlsx,.csv",
  legal: ".pdf,.docx", document: ".pdf,.docx,.txt", other: ".pdf,.docx,.txt",
};
const FILE_MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  pdf: "application/pdf", txt: "text/plain", csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export function fileFieldErrors(error: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (error instanceof ApiError && Array.isArray(error.details)) {
    for (const detail of error.details) {
      if (Array.isArray(detail.loc) && typeof detail.msg === "string") {
        const field = detail.loc[detail.loc.length - 1];
        if (typeof field === "string") result[field] = detail.msg;
      }
    }
  }
  return result;
}

const BASE_URL = (process.env.NEXT_PUBLIC_API_URL || "/api/v1").replace(/\/+$/, "");

const ACCESS_KEY = "forma.access_token";
const REFRESH_KEY = "forma.refresh_token";

/* ------------------------------------------------------------------ tokens */

function getStorageItem(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setStorageItem(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch { /* Storage might be restricted; memory cache still works */ }
}

function removeStorageItem(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch { /* Storage might be restricted */ }
}

let cachedAccessToken: string | null = null;
let cachedRefreshToken: string | null = null;

export function getAccessToken(): string | null {
  if (cachedAccessToken) return cachedAccessToken;
  const stored = getStorageItem(ACCESS_KEY);
  if (stored) cachedAccessToken = stored;
  return stored;
}

export function getRefreshToken(): string | null {
  if (cachedRefreshToken) return cachedRefreshToken;
  const stored = getStorageItem(REFRESH_KEY);
  if (stored) cachedRefreshToken = stored;
  return stored;
}

export function setTokens(tokens: { access_token: string; refresh_token: string }): void {
  cachedAccessToken = tokens.access_token;
  cachedRefreshToken = tokens.refresh_token;
  setStorageItem(ACCESS_KEY, tokens.access_token);
  setStorageItem(REFRESH_KEY, tokens.refresh_token);
}

export function clearTokens(): void {
  cachedAccessToken = null;
  cachedRefreshToken = null;
  removeStorageItem(ACCESS_KEY);
  removeStorageItem(REFRESH_KEY);
}

/** Fired when the session is gone (refresh failed) so the app can react. */
export const UNAUTHENTICATED_EVENT = "forma:unauthenticated";

/*
 * Admin console session (Step 15a). Deliberately NOT in localStorage: the
 * admin access token lives only in this module's memory, and the refresh
 * token is an HttpOnly, SameSite=Strict cookie scoped to /api/v1/admin/auth
 * that JavaScript never sees. A page reload therefore starts with no access
 * token and the first admin request silently refreshes via the cookie. This
 * needs the same-origin BASE_URL (the default "/api/v1" Next proxy).
 */
let adminAccessToken: string | null = null;

export function getAdminAccessToken(): string | null {
  return adminAccessToken;
}

export function clearAdminSession(): void {
  adminAccessToken = null;
}

/** Fired when the admin session is gone (cookie refresh failed). */
export const ADMIN_UNAUTHENTICATED_EVENT = "forma:admin-unauthenticated";

/* ------------------------------------------------------------------ errors */

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

/** Every failed request throws this. `code` is the backend's error code. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.name = "ApiError";
    this.status = status;
    this.code = body.code;
    this.details = body.details;
  }
}

function toApiError(status: number, payload: unknown): ApiError {
  // Standard shape: { error: { code, message, details? } }
  if (payload && typeof payload === "object" && "error" in payload) {
    const err = (payload as { error: ApiErrorBody }).error;
    if (err && typeof err.message === "string") {
      return new ApiError(status, err);
    }
  }
  // FastAPI 422: { detail: [{ loc, msg, type, ... }] } → map into our shape.
  if (status === 422 && Array.isArray((payload as { detail?: unknown })?.detail)) {
    const detail = (payload as { detail: Array<{ msg?: string; loc?: (string | number)[] }> })
      .detail;
    const message =
      detail.map((d) => d.msg).filter(Boolean).join("; ") || "Please check the highlighted fields.";
    return new ApiError(status, { code: "VALIDATION_ERROR", message, details: detail });
  }
  if (status === 401) {
    return new ApiError(status, { code: "UNAUTHORIZED", message: "Please sign in to continue." });
  }
  if (status === 403) {
    return new ApiError(status, {
      code: "FORBIDDEN",
      message: "You don’t have permission to do that.",
    });
  }
  if (status === 429) {
    return new ApiError(status, {
      code: "RATE_LIMITED",
      message: "Too many attempts. Please try again later.",
    });
  }
  if (status >= 500) {
    return new ApiError(status, {
      code: "INTERNAL_ERROR",
      message: "Something went wrong on our side. Please try again.",
    });
  }
  return new ApiError(status, { code: "REQUEST_FAILED", message: "Request failed." });
}

/**
 * Team list filters (Step 3d item 10) — all whitelisted server-side.
 * Extends Record<string, …> so it satisfies RequestOptions["query"] without
 * a cast (same shape apiRequest already expects).
 */
export interface MemberListQuery extends Record<
  string,
  string | number | boolean | undefined
> {
  role?: OrgRole;
  status?: "active" | "deactivated" | "invited" | "all";
  department?: Department;
  q?: string;
  sort?: "name" | "-name" | "joined" | "-joined" | "last_active" | "-last_active";
  limit?: number;
  offset?: number;
}

/**
 * GET /organizations/permissions. Derived from the endpoint's own response
 * rather than hand-written, so a backend matrix change flows through.
 */
export type PermissionMatrix =
  operations["get_permissions_api_v1_organizations_permissions_get"]["responses"][200]["content"]["application/json"];

/* ----------------------------------------------------------------- request */

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** JSON body. Omit for GET. */
  body?: unknown;
  /** Attach the bearer access token (default true). */
  auth?: boolean;
  /** Query string params; undefined values are dropped. */
  query?: Record<string, string | number | boolean | readonly string[] | null | undefined>;
  signal?: AbortSignal;
  responseType?: "blob";
}

async function rawFetch<T>(
  path: string,
  opts: RequestOptions,
  accessToken: string | null,
): Promise<T> {
  // Relative BASE_URL (the default) resolves against the page origin in the
  // browser; an absolute NEXT_PUBLIC_API_URL is used as-is. No window access
  // so the module stays SSR-safe.
  let url = BASE_URL + path;
  if (opts.query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(opts.query)) {
      if (Array.isArray(value)) value.forEach(item => params.append(key, item));
      else if (value !== undefined && value !== null) params.set(key, String(value));
    }
    const qs = params.toString();
    if (qs) url += (url.includes("?") ? "&" : "?") + qs;
  }
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  // apiRequest passes a token for every request unless auth is explicitly
  // disabled. Use that resolved token here rather than opts.auth, whose
  // undefined default means "authenticated".
  if (accessToken) headers["Authorization"] = `Bearer ${accessToken}`;

  const res = await fetch(url, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  });

  if (res.status === 204) return undefined as T;
  if (res.ok && opts.responseType === "blob") return await res.blob() as T;

  const text = await res.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!res.ok) throw toApiError(res.status, payload);
  return payload as T;
}

/** Single-flight refresh: concurrent 401s share one refresh call. */
let refreshInFlight: Promise<TokenResponse | null> | null = null;

async function refreshTokens(): Promise<TokenResponse | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const refreshToken = getRefreshToken();
    if (!refreshToken) return null;
    try {
      const tokens = await rawFetch<TokenResponse>(
        "/auth/refresh",
        { body: { refresh_token: refreshToken }, auth: false },
        null,
      );
      setTokens(tokens);
      return tokens;
    } catch {
      clearTokens();
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

function emitUnauthenticated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(UNAUTHENTICATED_EVENT));
  }
}

/**
 * Perform an API request. Throws ApiError on failure.
 * On 401 (with a stored refresh token) refreshes once and retries the
 * request a single time; if the refresh fails, tokens are cleared and the
 * `forma:unauthenticated` event fires.
 */
export async function apiRequest<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const withAuth = opts.auth !== false;
  const token = withAuth ? getAccessToken() : null;

  try {
    return await rawFetch<T>(path, opts, token);
  } catch (err) {
    const canRetry =
      err instanceof ApiError &&
      err.status === 401 &&
      withAuth &&
      getRefreshToken() !== null &&
      !path.startsWith("/auth/"); // never refresh-loop on auth endpoints themselves
    if (!canRetry) throw err;

    const tokens = await refreshTokens();
    if (!tokens) {
      emitUnauthenticated();
      throw err;
    }
    return rawFetch<T>(path, opts, tokens.access_token);
  }
}

/** Single-flight admin refresh: the cookie rotates, so never run two at once. */
let adminRefreshInFlight: Promise<AdminTokenResponse | null> | null = null;

/**
 * Rotate the admin session through the HttpOnly refresh cookie. Returns null
 * (and drops the in-memory token) when there is no live admin session.
 */
export async function refreshAdminSession(): Promise<AdminTokenResponse | null> {
  if (adminRefreshInFlight) return adminRefreshInFlight;
  adminRefreshInFlight = (async () => {
    try {
      const tokens = await rawFetch<AdminTokenResponse>(
        "/admin/auth/refresh",
        { method: "POST", auth: false },
        null,
      );
      adminAccessToken = tokens.access_token;
      return tokens;
    } catch {
      adminAccessToken = null;
      return null;
    } finally {
      adminRefreshInFlight = null;
    }
  })();
  return adminRefreshInFlight;
}

function emitAdminUnauthenticated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(ADMIN_UNAUTHENTICATED_EVENT));
  }
}

/**
 * apiRequest for admin routes: same URL building and ApiError mapping, but
 * the bearer is the in-memory admin token and a 401 refreshes once through
 * the admin cookie (never the user refresh token, so an admin 401 can never
 * sign the user session out, and vice versa).
 */
export async function adminRequest<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const withAuth = opts.auth !== false;
  try {
    return await rawFetch<T>(path, opts, withAuth ? adminAccessToken : null);
  } catch (err) {
    const canRetry =
      err instanceof ApiError &&
      err.status === 401 &&
      withAuth &&
      !path.startsWith("/admin/auth/");
    if (!canRetry) throw err;
    const tokens = await refreshAdminSession();
    if (!tokens) {
      emitAdminUnauthenticated();
      throw err;
    }
    return rawFetch<T>(path, opts, tokens.access_token);
  }
}

/**
 * Like apiRequest, but returns the raw response body as text.
 *
 * Needed for non-JSON responses (the team CSV export). It reuses the SAME
 * auth header, ApiError mapping and single-flight refresh-then-retry rule
 * as apiRequest, so there is still exactly one request path in the app —
 * pages never call fetch() themselves.
 */
export async function apiRequestText(
  path: string,
  opts: RequestOptions = {},
): Promise<string> {
  const withAuth = opts.auth !== false;
  const read = async (token: string | null): Promise<string> => {
    let url = BASE_URL + path;
    if (opts.query) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(opts.query)) {
        if (Array.isArray(value)) value.forEach(item => params.append(key, item));
      else if (value !== undefined && value !== null) params.set(key, String(value));
      }
      const qs = params.toString();
      if (qs) url += (url.includes("?") ? "&" : "?") + qs;
    }
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const res = await fetch(url, { method: "GET", headers, signal: opts.signal });
    if (!res.ok) {
      const text = await res.text();
      let payload: unknown = null;
      try {
        payload = text ? JSON.parse(text) : null;
      } catch {
        payload = null;
      }
      throw toApiError(res.status, payload);
    }
    return res.text();
  };

  const token = withAuth ? getAccessToken() : null;
  try {
    return await read(token);
  } catch (err) {
    const canRetry =
      err instanceof ApiError &&
      err.status === 401 &&
      withAuth &&
      getRefreshToken() !== null;
    if (!canRetry) throw err;
    const tokens = await refreshTokens();
    if (!tokens) {
      emitUnauthenticated();
      throw err;
    }
    return read(tokens.access_token);
  }
}

/* -------------------------------------------------------- typed endpoints */

// Steps 9g/9h: contracts generated from backend OpenAPI.
export type RoomRead = components["schemas"]["RoomRead"];
export type RoomPut = components["schemas"]["RoomPut"];
export type FolderRead = components["schemas"]["FolderRead"];
export type FolderCreate = components["schemas"]["FolderCreate"];
export type FolderUpdate = components["schemas"]["FolderUpdate"];
export type DocumentVisibility = "private" | "approved_investors" | "public";
export type DocumentRead = components["schemas"]["DocumentRead"];
export type DocumentCreate = Omit<components["schemas"]["DocumentCreate"], "visibility"> & {
  visibility?: DocumentVisibility;
};
export type DocumentUpdate = Omit<components["schemas"]["DocumentUpdate"], "visibility"> & {
  visibility?: DocumentVisibility;
};
export type PublicDocumentRead = {
  id: string;
  name: string;
  version: string;
  folder_name?: string | null;
  updated_at: string;
};
export type VersionRead = components["schemas"]["VersionRead"];
export type AccessRead = components["schemas"]["AccessRead"];
export type AccessCreate = components["schemas"]["AccessCreate"];
export type AccessDecision = components["schemas"]["AccessDecision"];
export type NDAAcceptance = components["schemas"]["NDAAcceptance"];
export type ViewRead = components["schemas"]["ViewRead"];
export type InvestorRoomRead = components["schemas"]["InvestorRoomRead"];
export type InvestorFolderRead = components["schemas"]["InvestorFolderRead"];
export type InvestorDocumentRead = components["schemas"]["InvestorDocumentRead"];
export type RoomPage<T> = Omit<components["schemas"]["Page_FolderRead_"], "items"> & { items: T[] };
export type RoomQuery = { startup_org_id?: string; limit?: number; offset?: number; folder_id?: string; document_id?: string; status?: "pending" | "approved" | "denied" | "expired" | "revoked" };
const roomPath = (orgId: string) => `/organizations/${orgId}/data-room`;
const accessPath = "/investors/data-room-access-requests";

/** Development storage is signed too, but its loopback URL belongs to the server,
 * not the preview browser. Keep it on the existing same-origin API proxy. */
export function browserStorageUrl(value: string): string {
  try {
    const url = new URL(value);
    if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      && /^\/api\/v1\/files\/local-(upload|serve)\//.test(url.pathname)) {
      return url.pathname + url.search;
    }
  } catch { /* Already-relative signed URLs need no conversion. */ }
  return value;
}

async function uploadPrivateFile(path: string, kind: FileKind, file: File, signal?: AbortSignal): Promise<FileRead> {
  const extension = file.name.split(".").pop()?.toLowerCase() || "";
  const mime = FILE_MIME[extension];
  const maxMiB = kind === "image" || kind === "logo" ? 5 : kind === "resume" ? 10 : 25;
  if (!mime || !FILE_ACCEPT[kind].split(",").includes(`.${extension}`) || file.size <= 0 || file.size > maxMiB * 1024 * 1024) {
    throw new ApiError(422, { code: "VALIDATION_ERROR", message: `Choose a supported ${kind.replaceAll("_", " ")} file (maximum ${maxMiB} MiB).`, details: [{ loc: ["body", "file_name"], msg: `Supported: ${FILE_ACCEPT[kind]}; maximum ${maxMiB} MiB.` }] });
  }
  const reservation = await apiRequest<FileUploadRead>(path, {
    method: "POST", body: { kind, file_name: file.name, mime_type: mime, byte_size: file.size } satisfies FileUploadCreate, signal,
  });
  // Signed R2 PUT is intentionally not sent through authenticated apiRequest.
  // No cookies, platform bearer token, auto-refresh, or automatic byte retry.
  let response: Response;
  try {
    response = await fetch(browserStorageUrl(reservation.upload_url), {
      method: "PUT", headers: reservation.headers, body: file, credentials: "omit", redirect: "error", signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(0, { code: "STORAGE_UPLOAD_FAILED", message: "Could not upload to private storage. Check your connection and bucket CORS, then select the file again." });
  }
  if (!response.ok) throw new ApiError(response.status, { code: "STORAGE_UPLOAD_FAILED", message: "Private storage rejected the upload. Select the file again to get a fresh upload URL." });
  let current = await api.files.confirm(reservation.file.id, signal);
  const deadline = Date.now() + 10_000;
  while (current.upload_status !== "ready" || current.scan_status !== "clean") {
    if (
      current.upload_status === "rejected" ||
      current.upload_status === "expired" ||
      current.scan_status === "infected" ||
      current.scan_status === "failed"
    ) {
      throw new ApiError(422, {
        code: "FILE_REJECTED",
        message: "The uploaded file failed validation or security scanning. Please select another file.",
      });
    }
    if (Date.now() >= deadline) {
      throw new ApiError(408, {
        code: "FILE_PROCESSING_TIMEOUT",
        message: "The file is still being scanned. Please try submitting again in a moment.",
      });
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 250);
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      }, { once: true });
    });
    current = await api.files.get(reservation.file.id, signal);
  }
  return current;
}

// Step 7b/7c: request and response contracts come from generated OpenAPI.
export type MarketplaceJob = components["schemas"]["MarketplaceJob"];
export type HiringCompany = components["schemas"]["HiringCompany"];
export type ApplicationRead = components["schemas"]["ApplicationRead"];
export type ApplicationCreate = components["schemas"]["ApplicationCreate"];
export type ApplicationStage = components["schemas"]["ApplicationRead"]["stage"];
export type JobDiscoveryQuery = NonNullable<import("./schema").operations["search_authenticated_api_v1_jobs_get"]["parameters"]["query"]>;
export type HiringStartupQuery = NonNullable<import("./schema").operations["startups_authenticated_api_v1_hiring_startups_get"]["parameters"]["query"]>;
export type OwnApplicationQuery = NonNullable<import("./schema").operations["list_applications_api_v1_applications_get"]["parameters"]["query"]>;

// Step 7d: generated contracts, same bearer/refresh/error transport as all other features.
export type ApplicantRead = components["schemas"]["ApplicantRead"];
export type ApplicantQuery = NonNullable<import("./schema").operations["applicants_api_v1_organizations__org_id__jobs__job_id__applications_get"]["parameters"]["query"]>;
export type OrgApplicantQuery = ApplicantQuery & { job_id?: string };
export type PipelinePatch = components["schemas"]["PipelinePatch"];
const pipelinePath = (orgId: string, jobId: string) => `/organizations/${orgId}/jobs/${jobId}`;
const applicantPath = (orgId: string, jobId: string, id: string) => `${pipelinePath(orgId, jobId)}/applications/${id}`;

// Step 7e: scorecard templates, per-applicant scores and blind-safe compare.
export type ScorecardRead = components["schemas"]["ScorecardRead"];
export type ScorecardCreate = components["schemas"]["ScorecardCreate"];
export type ScorecardUpdate = components["schemas"]["ScorecardUpdate"];
export type ScorecardPage = components["schemas"]["ScorecardPage"];
export type ApplicationScoresRead = components["schemas"]["ApplicationScoresRead"];
export type ScoresPut = components["schemas"]["ScoresPut"];
export type CompareRead = components["schemas"]["CompareRead"];
export type ScorecardQuery = NonNullable<
  import("./schema").operations["list_scorecards_api_v1_organizations__org_id__scorecards_get"]["parameters"]["query"]
>;

// Step 7f: interviews, participants and panel feedback.
export type InterviewCreate = components["schemas"]["InterviewCreate"];
export type InterviewUpdate = components["schemas"]["InterviewUpdate"];
export type InterviewCancel = components["schemas"]["InterviewCancel"];
export type InterviewRead = components["schemas"]["InterviewRead"];
export type InterviewDetailRead = components["schemas"]["InterviewDetailRead"];
export type InterviewPage = components["schemas"]["InterviewPage"];
export type InterviewFeedbackPut = components["schemas"]["FeedbackPut"];
export type InterviewFeedbackRead = components["schemas"]["FeedbackRead"];
export type InterviewRespondPut = components["schemas"]["RespondPut"];
export type InterviewParticipantRead = components["schemas"]["ParticipantRead"];
export type CandidateInterviewRead = components["schemas"]["CandidateInterviewRead"];
export type CandidateInterviewPage = components["schemas"]["CandidateInterviewPage"];
export type InterviewQuery = NonNullable<
  import("./schema").operations["list_interviews_api_v1_organizations__org_id__interviews_get"]["parameters"]["query"]
>;

// Step 7u: the job seeker dashboard's interviews across my applications.
export type MyInterviewsQuery = NonNullable<
  import("./schema").operations["my_interviews_api_v1_interviews_mine_get"]["parameters"]["query"]
>;

// Step 7g: job offers (the existing `api.offers` group above is the
// Step 9i investor offer flow — different resource, same transport).
export type JobOfferRead = components["schemas"]["OfferRead"];
export type JobOfferPage = components["schemas"]["OfferPage"];
export type JobOfferCreate = components["schemas"]["OfferCreate"];
export type JobOfferUpdate = components["schemas"]["OfferUpdate"];
export type JobOfferDecline = components["schemas"]["OfferDecline"];
export type JobOfferStatus = components["schemas"]["OfferStatus"];
export type OfferDeclineReasonRead = components["schemas"]["OfferDeclineReasonRead"];
export type JobOfferListQuery = NonNullable<
  import("./schema").operations["list_offers_api_v1_organizations__org_id__offers_get"]["parameters"]["query"]
>;
export type MyOffersQuery = NonNullable<
  import("./schema").operations["my_offers_api_v1_offers_mine_get"]["parameters"]["query"]
>;

// Step 7h: hires, onboarding checklist and org templates.
export type HireRead = components["schemas"]["HireRead"];
export type HirePage = components["schemas"]["HirePage"];
export type HireCreate = components["schemas"]["HireCreate"];
export type HireUpdate = components["schemas"]["HireUpdate"];
export type HireStatus = components["schemas"]["HireStatus"];
export type HireListQuery = NonNullable<
  import("./schema").operations["list_hires_api_v1_organizations__org_id__hires_get"]["parameters"]["query"]
>;
export type OnboardingItemRead = components["schemas"]["OnboardingItemRead"];
export type OnboardingItemPage = components["schemas"]["OnboardingItemPage"];
export type OnboardingItemUpdate = components["schemas"]["OnboardingItemUpdate"];
export type OnboardingItemStatus = components["schemas"]["OnboardingItemStatus"];
export type HireDocumentCreate = components["schemas"]["HireDocumentCreate"];
export type HireDocumentUpdate = components["schemas"]["HireDocumentUpdate"];
export type HireDocumentRead = components["schemas"]["HireDocumentRead"];
export type HireDocumentPage = components["schemas"]["HireDocumentPage"];
export type OnboardingTemplateRead = components["schemas"]["TemplateRead"];
export type OnboardingTemplatePage = components["schemas"]["TemplatePage"];
export type OnboardingTemplateCreate = components["schemas"]["TemplateCreate"];
export type OnboardingTemplateUpdate = components["schemas"]["TemplateUpdate"];
export type TemplateItemRead = components["schemas"]["TemplateItemRead"];
export type TemplateListQuery = NonNullable<
  import("./schema").operations["list_templates_api_v1_organizations__org_id__onboarding_templates_get"]["parameters"]["query"]
>;

// Step 7i: hiring requests (internal headcount approvals).
export type HiringRequestRead = components["schemas"]["HiringRequestRead"];
export type HiringRequestPage = components["schemas"]["HiringRequestPage"];
export type HiringRequestCreate = components["schemas"]["HiringRequestCreate"];
export type HiringRequestUpdate = components["schemas"]["HiringRequestUpdate"];
export type HiringRequestListQuery = NonNullable<
  import("./schema").operations["list_hiring_requests_api_v1_organizations__org_id__hiring_requests_get"]["parameters"]["query"]
>;

// Step 7j: talent search, shortlists and outreach.
export type TalentCard = components["schemas"]["TalentCard"];
export type TalentSearchPage = components["schemas"]["TalentSearchPage"];
export type TalentSearchQuery = NonNullable<
  import("./schema").operations["talent_search_api_v1_organizations__org_id__talent_search_get"]["parameters"]["query"]
>;
export type ShortlistRead = components["schemas"]["ShortlistRead"];
export type ShortlistPage = components["schemas"]["ShortlistPage"];
export type ShortlistDetail = components["schemas"]["ShortlistDetail"];
export type ShortlistCreate = components["schemas"]["ShortlistCreate"];
export type ShortlistUpdate = components["schemas"]["ShortlistUpdate"];
export type ShortlistListQuery = NonNullable<
  import("./schema").operations["list_shortlists_api_v1_organizations__org_id__talent_shortlists_get"]["parameters"]["query"]
>;
export type OutreachRead = components["schemas"]["OutreachRead"];
export type OutreachPage = components["schemas"]["OutreachPage"];
export type OutreachCreate = components["schemas"]["OutreachCreate"];
export type OutreachBulkCreate = components["schemas"]["OutreachBulkCreate"];
export type OutreachBulkResult = components["schemas"]["OutreachBulkResult"];
export type OutreachListQuery = NonNullable<
  import("./schema").operations["list_outreach_api_v1_organizations__org_id__talent_outreach_get"]["parameters"]["query"]
>;
export type CandidateInvitationRead = {
  id: string;
  job_id: string;
  job_title: string;
  job_department?: string | null;
  job_location?: string | null;
  job_work_mode?: string | null;
  org_id: string;
  org_name: string;
  org_logo_url?: string | null;
  org_slug?: string | null;
  sent_by_name?: string | null;
  note?: string | null;
  created_at: string;
  applied: boolean;
  application_id?: string | null;
};
export type CandidateInvitationPage = {
  items: CandidateInvitationRead[];
  total: number;
  limit: number;
  offset: number;
};

const scorecardPath = (orgId: string) => `/organizations/${orgId}/scorecards`;
const interviewListPath = (orgId: string) => `/organizations/${orgId}/interviews`;
const interviewPath = (orgId: string, id: string) => `${interviewListPath(orgId)}/${id}`;
const scheduleInterviewPath = (orgId: string, jobId: string, applicationId: string) =>
  `${pipelinePath(orgId, jobId)}/applications/${applicationId}/interviews`;
const jobOfferListPath = (orgId: string) => `/organizations/${orgId}/offers`;
const offerPath = (id: string) => `/offers/${id}`;
const hireListPath = (orgId: string) => `/organizations/${orgId}/hires`;
const hirePath = (id: string) => `/hires/${id}`;
const onboardingTemplatePath = (orgId: string) =>
  `/organizations/${orgId}/onboarding-templates`;
const hiringRequestListPath = (orgId: string) => `/organizations/${orgId}/hiring-requests`;
const hiringRequestPath = (id: string) => `/hiring-requests/${id}`;
const talentOrgPath = (orgId: string) => `/organizations/${orgId}/talent`;
const shortlistPath = (id: string) => `/talent/shortlists/${id}`;

export const api = {
  applicants: {
    listOrg: (org: string, query: OrgApplicantQuery = {}, signal?: AbortSignal) => apiRequest<components["schemas"]["ApplicantPage"]>(`/organizations/${org}/applications`, { query, signal }),
    list: (org: string, job: string, query: ApplicantQuery = {}, signal?: AbortSignal) => apiRequest<components["schemas"]["ApplicantPage"]>(`${pipelinePath(org, job)}/applications`, { query, signal }),
    get: (org: string, job: string, id: string, signal?: AbortSignal) => apiRequest<ApplicantRead>(applicantPath(org, job, id), { signal }),
    update: (org: string, job: string, id: string, body: PipelinePatch) => apiRequest<ApplicantRead>(applicantPath(org, job, id), { method: "PATCH", body }),
    history: (org: string, job: string, id: string, query: {limit?: number; offset?: number} = {}, signal?: AbortSignal) => apiRequest<components["schemas"]["StageEventPage"]>(`${applicantPath(org, job, id)}/stage-events`, { query, signal }),
    notes: (org: string, job: string, id: string, query: {limit?: number; offset?: number} = {}, signal?: AbortSignal) => apiRequest<components["schemas"]["NotePage"]>(`${applicantPath(org, job, id)}/notes`, { query, signal }),
    addNote: (org: string, job: string, id: string, body: components["schemas"]["NoteCreate"]) => apiRequest<components["schemas"]["NoteRead"]>(`${applicantPath(org, job, id)}/notes`, { method: "POST", body }),
    deleteNote: (org: string, job: string, id: string, note: string) => apiRequest<void>(`${applicantPath(org, job, id)}/notes/${note}`, { method: "DELETE" }),
    settings: (org: string, job: string, body: components["schemas"]["ReviewSettingsPatch"]) => apiRequest<components["schemas"]["ReviewSettingsRead"]>(`${pipelinePath(org, job)}/review-settings`, { method: "PATCH", body }),
    resume: (org: string, job: string, id: string, query: { disposition?: "attachment" | "inline" } = {}, signal?: AbortSignal) =>
      apiRequest<FileDownloadRead>(`${applicantPath(org, job, id)}/resume-download`, { method: "POST", body: {}, query, signal }),
  },
  scorecards: {
    list: (org: string, query: ScorecardQuery = {}, signal?: AbortSignal) =>
      apiRequest<ScorecardPage>(scorecardPath(org), { query, signal }),
    get: (org: string, id: string, signal?: AbortSignal) =>
      apiRequest<ScorecardRead>(`${scorecardPath(org)}/${id}`, { signal }),
    create: (org: string, body: ScorecardCreate) =>
      apiRequest<ScorecardRead>(scorecardPath(org), { method: "POST", body }),
    patch: (org: string, id: string, body: ScorecardUpdate) =>
      apiRequest<ScorecardRead>(`${scorecardPath(org)}/${id}`, { method: "PATCH", body }),
    delete: (org: string, id: string) =>
      apiRequest<void>(`${scorecardPath(org)}/${id}`, { method: "DELETE" }),
    scores: (org: string, job: string, application: string, signal?: AbortSignal) =>
      apiRequest<ApplicationScoresRead>(`${applicantPath(org, job, application)}/scores`, { signal }),
    putScores: (org: string, job: string, application: string, body: ScoresPut) =>
      apiRequest<ApplicationScoresRead>(`${applicantPath(org, job, application)}/scores`, { method: "PUT", body }),
    compare: (org: string, job: string, applicationIds: string[], signal?: AbortSignal) =>
      apiRequest<CompareRead>(`${pipelinePath(org, job)}/compare`, { query: { application_ids: applicationIds }, signal }),
  },
  interviews: {
    list: (org: string, query: InterviewQuery = {}, signal?: AbortSignal) =>
      apiRequest<InterviewPage>(interviewListPath(org), { query, signal }),
    get: (org: string, id: string, signal?: AbortSignal) =>
      apiRequest<InterviewDetailRead>(interviewPath(org, id), { signal }),
    schedule: (org: string, job: string, application: string, body: InterviewCreate) =>
      apiRequest<InterviewDetailRead>(scheduleInterviewPath(org, job, application), { method: "POST", body }),
    patch: (org: string, id: string, body: InterviewUpdate) =>
      apiRequest<InterviewDetailRead>(interviewPath(org, id), { method: "PATCH", body }),
    cancel: (org: string, id: string, body: InterviewCancel) =>
      apiRequest<InterviewDetailRead>(`${interviewPath(org, id)}/cancel`, { method: "POST", body }),
    complete: (org: string, id: string) =>
      apiRequest<InterviewDetailRead>(`${interviewPath(org, id)}/complete`, { method: "POST", body: {} }),
    putFeedback: (org: string, id: string, body: InterviewFeedbackPut) =>
      apiRequest<InterviewFeedbackRead>(`${interviewPath(org, id)}/feedback`, { method: "PUT", body }),
    respond: (id: string, body: InterviewRespondPut) =>
      apiRequest<InterviewParticipantRead>(`/interviews/${id}/respond`, { method: "PUT", body }),
    candidateList: (application: string, query: { limit?: number; offset?: number } = {}, signal?: AbortSignal) =>
      apiRequest<CandidateInterviewPage>(`/applications/${application}/interviews`, { query, signal }),
    candidateGet: (application: string, id: string, signal?: AbortSignal) =>
      apiRequest<CandidateInterviewRead>(`/applications/${application}/interviews/${id}`, { signal }),
    /** Candidate side (7u): interviews on all my own applications; `window` = upcoming|past. */
    mine: (query: MyInterviewsQuery = {}, signal?: AbortSignal) =>
      apiRequest<CandidateInterviewPage>("/interviews/mine", { query, signal }),
  },
  // --- Step 7g: job offers (employer pipeline + candidate responses) ----
  jobOffers: {
    list: (org: string, query: JobOfferListQuery = {}, signal?: AbortSignal) =>
      apiRequest<JobOfferPage>(jobOfferListPath(org), { query, signal }),
    create: (org: string, job: string, application: string, body: JobOfferCreate) =>
      apiRequest<JobOfferRead>(
        `/organizations/${org}/jobs/${job}/applications/${application}/offers`,
        { method: "POST", body },
      ),
    get: (id: string, signal?: AbortSignal) =>
      apiRequest<JobOfferRead>(offerPath(id), { signal }),
    patch: (id: string, body: JobOfferUpdate) =>
      apiRequest<JobOfferRead>(offerPath(id), { method: "PATCH", body }),
    /** Draft → sent; moves the application to `offered`. */
    send: (id: string) =>
      apiRequest<JobOfferRead>(`${offerPath(id)}/send`, { method: "POST", body: {} }),
    /** Sent/draft → withdrawn; reverts `offered` → `interview`. */
    withdraw: (id: string) =>
      apiRequest<JobOfferRead>(`${offerPath(id)}/withdraw`, { method: "POST", body: {} }),
    /** Candidate accept (own application only). */
    accept: (id: string) =>
      apiRequest<JobOfferRead>(`${offerPath(id)}/accept`, { method: "POST", body: {} }),
    /** Candidate decline with a seeded reason (no free text). */
    decline: (id: string, body: JobOfferDecline) =>
      apiRequest<JobOfferRead>(`${offerPath(id)}/decline`, { method: "POST", body }),
    /** All my received offers across my applications (drafts hidden). */
    mine: (query: MyOffersQuery = {}, signal?: AbortSignal) =>
      apiRequest<JobOfferPage>(`/offers/mine`, { query, signal }),
    declineReasons: (signal?: AbortSignal) =>
      apiRequest<OfferDeclineReasonRead[]>(`/offer-decline-reasons`, { signal }),
  },
  // --- Step 7h: hires, onboarding checklist and documents ---------------
  hires: {
    list: (org: string, query: HireListQuery = {}, signal?: AbortSignal) =>
      apiRequest<HirePage>(hireListPath(org), { query, signal }),
    get: (id: string, signal?: AbortSignal) =>
      apiRequest<HireRead>(hirePath(id), { signal }),
    patch: (id: string, body: HireUpdate) =>
      apiRequest<HireRead>(hirePath(id), { method: "PATCH", body }),
    /** Turn an accepted offer into a hire (D12 defaults apply). */
    createFromOffer: (offerId: string, body: HireCreate) =>
      apiRequest<HireRead>(`/offers/${offerId}/hire`, { method: "POST", body }),
    onboardingItems: (hireId: string, query: { limit?: number; offset?: number } = {}, signal?: AbortSignal) =>
      apiRequest<OnboardingItemPage>(`${hirePath(hireId)}/onboarding-items`, { query, signal }),
    patchOnboardingItem: (hireId: string, itemId: string, body: OnboardingItemUpdate) =>
      apiRequest<OnboardingItemRead>(
        `${hirePath(hireId)}/onboarding-items/${itemId}`,
        { method: "PATCH", body },
      ),
    documents: (hireId: string, query: { limit?: number; offset?: number } = {}, signal?: AbortSignal) =>
      apiRequest<HireDocumentPage>(`${hirePath(hireId)}/documents`, { query, signal }),
    createDocument: (hireId: string, body: HireDocumentCreate) =>
      apiRequest<HireDocumentRead>(`${hirePath(hireId)}/documents`, { method: "POST", body }),
    patchDocument: (id: string, body: HireDocumentUpdate) =>
      apiRequest<HireDocumentRead>(`/documents/${id}`, { method: "PATCH", body }),
    downloadDocument: (id: string) =>
      apiRequest<FileDownloadRead>(`/documents/${id}/download`, { method: "POST", body: {} }),
  },
  // --- Step 7h: org onboarding templates (checklist authoring) ----------
  onboardingTemplates: {
    list: (org: string, query: TemplateListQuery = {}, signal?: AbortSignal) =>
      apiRequest<OnboardingTemplatePage>(onboardingTemplatePath(org), { query, signal }),
    create: (org: string, body: OnboardingTemplateCreate) =>
      apiRequest<OnboardingTemplateRead>(onboardingTemplatePath(org), { method: "POST", body }),
    get: (org: string, id: string, signal?: AbortSignal) =>
      apiRequest<OnboardingTemplateRead>(`${onboardingTemplatePath(org)}/${id}`, { signal }),
    patch: (org: string, id: string, body: OnboardingTemplateUpdate) =>
      apiRequest<OnboardingTemplateRead>(
        `${onboardingTemplatePath(org)}/${id}`,
        { method: "PATCH", body },
      ),
  },
  // --- Step 7i: hiring requests (draft -> pending -> approved -> job) ----
  hiringRequests: {
    list: (org: string, query: HiringRequestListQuery = {}, signal?: AbortSignal) =>
      apiRequest<HiringRequestPage>(hiringRequestListPath(org), { query, signal }),
    create: (org: string, body: HiringRequestCreate) =>
      apiRequest<HiringRequestRead>(hiringRequestListPath(org), { method: "POST", body }),
    get: (id: string, signal?: AbortSignal) =>
      apiRequest<HiringRequestRead>(hiringRequestPath(id), { signal }),
    /** Content edits plus the submit (`status: "pending"`) / cancel intents. */
    patch: (id: string, body: HiringRequestUpdate) =>
      apiRequest<HiringRequestRead>(hiringRequestPath(id), { method: "PATCH", body }),
    approve: (id: string) =>
      apiRequest<HiringRequestRead>(`${hiringRequestPath(id)}/approve`, { method: "POST", body: {} }),
    reject: (id: string) =>
      apiRequest<HiringRequestRead>(`${hiringRequestPath(id)}/reject`, { method: "POST", body: {} }),
    /** Owner/admin: approved request -> draft job (returns the job). */
    convert: (id: string) =>
      apiRequest<JobRead>(`${hiringRequestPath(id)}/convert`, { method: "POST", body: {} }),
  },
  // --- Step 7j: talent search, shortlists, outreach ----------------------
  talent: {
    search: (org: string, query: TalentSearchQuery = {}, signal?: AbortSignal) =>
      apiRequest<TalentSearchPage>(`${talentOrgPath(org)}/search`, { query, signal }),
    shortlists: (org: string, query: ShortlistListQuery = {}, signal?: AbortSignal) =>
      apiRequest<ShortlistPage>(`${talentOrgPath(org)}/shortlists`, { query, signal }),
    createShortlist: (org: string, body: ShortlistCreate) =>
      apiRequest<ShortlistRead>(`${talentOrgPath(org)}/shortlists`, { method: "POST", body }),
    shortlist: (id: string, signal?: AbortSignal) =>
      apiRequest<ShortlistDetail>(shortlistPath(id), { signal }),
    renameShortlist: (id: string, body: ShortlistUpdate) =>
      apiRequest<ShortlistRead>(shortlistPath(id), { method: "PATCH", body }),
    deleteShortlist: (id: string) =>
      apiRequest<void>(shortlistPath(id), { method: "DELETE" }),
    addMember: (id: string, userId: string) =>
      apiRequest<TalentCard>(`${shortlistPath(id)}/members`, { method: "POST", body: { user_id: userId } }),
    removeMember: (id: string, userId: string) =>
      apiRequest<void>(`${shortlistPath(id)}/members/${userId}`, { method: "DELETE" }),
    outreach: (org: string, query: OutreachListQuery = {}, signal?: AbortSignal) =>
      apiRequest<OutreachPage>(`${talentOrgPath(org)}/outreach`, { query, signal }),
    sendOutreach: (org: string, body: OutreachCreate) =>
      apiRequest<OutreachRead>(`${talentOrgPath(org)}/outreach`, { method: "POST", body }),
    /** Counts only — privacy/applied/duplicate/budget skips never fail it. */
    bulkOutreach: (org: string, body: OutreachBulkCreate) =>
      apiRequest<OutreachBulkResult>(`${talentOrgPath(org)}/outreach/bulk`, { method: "POST", body }),
    /** Candidate side: list employer invitations to apply. */
    myInvitations: (query: { limit?: number; offset?: number } = {}, signal?: AbortSignal) =>
      apiRequest<CandidateInvitationPage>("/talent/invitations", { query, signal }),
  },
  careers: {
    jobs: (query: JobDiscoveryQuery = {}, authenticated = false, signal?: AbortSignal) => apiRequest<components["schemas"]["MarketplaceJobPage"]>(`${authenticated ? "" : "/public"}/jobs`, { query, auth: authenticated, signal }),
    job: (id: string, authenticated = false, signal?: AbortSignal) => apiRequest<MarketplaceJob>(`${authenticated ? "" : "/public"}/jobs/${id}`, { auth: authenticated, signal }),
    company: (id: string, authenticated = false, signal?: AbortSignal) => apiRequest<HiringCompany>(`${authenticated ? "" : "/public"}/companies/${id}`, { auth: authenticated, signal }),
    startups: (query: HiringStartupQuery = {}, authenticated = false, signal?: AbortSignal) => apiRequest<components["schemas"]["HiringCompanyPage"]>(`${authenticated ? "" : "/public"}/hiring-startups`, { query, auth: authenticated, signal }),
    context: (id: string, signal?: AbortSignal) => apiRequest<components["schemas"]["ApplicationContext"]>(`/jobs/${id}/application-context`, { signal }),
    submit: (id: string, body: ApplicationCreate) => apiRequest<ApplicationRead>(`/jobs/${id}/applications`, { body }),
    applications: (query: OwnApplicationQuery = {}, signal?: AbortSignal) => apiRequest<components["schemas"]["ApplicationPage"]>("/applications", { query, signal }),
    application: (id: string, signal?: AbortSignal) => apiRequest<ApplicationRead>(`/applications/${id}`, { signal }),
    history: (id: string, query: {limit?: number; offset?: number} = {}, signal?: AbortSignal) => apiRequest<components["schemas"]["StageEventPage"]>(`/applications/${id}/stage-events`, { query, signal }),
    withdraw: (id: string) => apiRequest<ApplicationRead>(`/applications/${id}/withdraw`, { body: {} }),
  },
  dataRooms: {
    get: (orgId: string, signal?: AbortSignal) => apiRequest<RoomRead>(roomPath(orgId), { signal }),
    save: (orgId: string, body: RoomPut) => apiRequest<RoomRead>(roomPath(orgId), { method: "PUT", body }),
    folders: (orgId: string, query: RoomQuery = {}, signal?: AbortSignal) => apiRequest<RoomPage<FolderRead>>(`${roomPath(orgId)}/folders`, { query, signal }),
    createFolder: (orgId: string, body: FolderCreate) => apiRequest<FolderRead>(`${roomPath(orgId)}/folders`, { body }),
    updateFolder: (orgId: string, id: string, body: FolderUpdate) => apiRequest<FolderRead>(`${roomPath(orgId)}/folders/${id}`, { method: "PATCH", body }),
    deleteFolder: (orgId: string, id: string) => apiRequest<void>(`${roomPath(orgId)}/folders/${id}`, { method: "DELETE" }),
    documents: (orgId: string, query: RoomQuery = {}, signal?: AbortSignal) => apiRequest<RoomPage<DocumentRead>>(`${roomPath(orgId)}/documents`, { query, signal }),
    createDocument: (orgId: string, body: DocumentCreate) => apiRequest<DocumentRead>(`${roomPath(orgId)}/documents`, { body }),
    updateDocument: (orgId: string, id: string, body: DocumentUpdate) => apiRequest<DocumentRead>(`${roomPath(orgId)}/documents/${id}`, { method: "PATCH", body }),
    deleteDocument: (orgId: string, id: string) => apiRequest<void>(`${roomPath(orgId)}/documents/${id}`, { method: "DELETE" }),
    ndaContent: (orgId: string, signal?: AbortSignal) =>
      apiRequest<Blob>(`${roomPath(orgId)}/nda-content`, { responseType: "blob", signal }),
    orgPublicDocuments: (orgId: string, query: RoomQuery = {}, signal?: AbortSignal) =>
      apiRequest<RoomPage<PublicDocumentRead>>(`${roomPath(orgId)}/public-documents`, { query, signal }),
    publicDocuments: (slug: string, query: RoomQuery = {}, signal?: AbortSignal) =>
      apiRequest<RoomPage<PublicDocumentRead>>(`/public/startups/${encodeURIComponent(slug)}/documents`, { auth: false, query, signal }),
    publicContent: (documentId: string, signal?: AbortSignal) =>
      apiRequest<Blob>(`/public/data-room-documents/${documentId}/content`, { auth: false, responseType: "blob", signal }),
    startupPublicDocuments: (identifier: string, query: RoomQuery = {}, signal?: AbortSignal) =>
      apiRequest<RoomPage<PublicDocumentRead>>(`/startups/${encodeURIComponent(identifier)}/public-documents`, { query, signal }),
    startupPublicContent: (identifier: string, documentId: string, signal?: AbortSignal) =>
      apiRequest<Blob>(`/startups/${encodeURIComponent(identifier)}/public-documents/${documentId}/content`, { responseType: "blob", signal }),
    versions: (orgId: string, id: string, query: RoomQuery = {}, signal?: AbortSignal) => apiRequest<RoomPage<VersionRead>>(`${roomPath(orgId)}/documents/${id}/versions`, { query, signal }),
    addVersion: (orgId: string, id: string, fileId: string) => apiRequest<VersionRead>(`${roomPath(orgId)}/documents/${id}/versions`, { body: { file_id: fileId } }),
    views: (orgId: string, query: RoomQuery = {}, signal?: AbortSignal) => apiRequest<RoomPage<ViewRead>>(`${roomPath(orgId)}/document-views`, { query, signal }),
    content: (id: string, versionId?: string, signal?: AbortSignal) => apiRequest<Blob>(`/data-room-documents/${id}/content`, { responseType: "blob", query: { version_id: versionId }, signal }),
  },
  dataRoomAccess: {
    create: (body: AccessCreate) => apiRequest<AccessRead>(accessPath, { body }),
    list: (query: RoomQuery = {}, signal?: AbortSignal) => apiRequest<RoomPage<AccessRead>>(accessPath, { query, signal }),
    get: (id: string, signal?: AbortSignal) => apiRequest<AccessRead>(`${accessPath}/${id}`, { signal }),
    withdraw: (id: string) => apiRequest<AccessRead>(`${accessPath}/${id}/withdraw`, { body: {} }),
    forStartup: (orgId: string, query: RoomQuery = {}, signal?: AbortSignal) => apiRequest<RoomPage<AccessRead>>(`${roomPath(orgId)}/access-requests`, { query, signal }),
    decide: (orgId: string, id: string, body: AccessDecision) => apiRequest<AccessRead>(`${roomPath(orgId)}/access-requests/${id}/decisions`, { body }),
    nda: (id: string, signal?: AbortSignal) => apiRequest<Blob>(`${accessPath}/${id}/nda-content`, { responseType: "blob", signal }),
    acceptNda: (id: string, body: NDAAcceptance) => apiRequest<AccessRead>(`${accessPath}/${id}/nda-acceptances`, { body }),
    room: (orgId: string, signal?: AbortSignal) => apiRequest<InvestorRoomRead>(`/investors/data-rooms/${orgId}`, { signal }),
    folders: (orgId: string, query: RoomQuery = {}, signal?: AbortSignal) => apiRequest<RoomPage<InvestorFolderRead>>(`/investors/data-rooms/${orgId}/folders`, { query, signal }),
    documents: (orgId: string, query: RoomQuery = {}, signal?: AbortSignal) => apiRequest<RoomPage<InvestorDocumentRead>>(`/investors/data-rooms/${orgId}/documents`, { query, signal }),
  },
  files: {
    listPersonal: (query: {limit?: number; offset?: number; kind?: FileKind} = {}, signal?: AbortSignal) => apiRequest<FilePage>("/users/me/files", { query, signal }),
    uploadPersonal: (kind: FileKind, file: File, signal?: AbortSignal) => uploadPrivateFile("/users/me/files/upload-requests", kind, file, signal),
    listOrganization: (orgId: string, query: { limit?: number; offset?: number; kind?: FileKind } = {}, signal?: AbortSignal) =>
      apiRequest<FilePage>(`/organizations/${orgId}/files`, { query, signal }),
    get: (id: string, signal?: AbortSignal) => apiRequest<FileRead>(`/files/${id}`, { signal }),
    confirm: (id: string, signal?: AbortSignal) =>
      apiRequest<FileRead>(`/files/${id}/confirm`, { method: "POST", body: {}, signal }),
    remove: (id: string) => apiRequest<void>(`/files/${id}`, { method: "DELETE" }),
    download: (id: string, variant: "original" | "thumbnail" = "original", signal?: AbortSignal) =>
      apiRequest<FileDownloadRead>(`/files/${id}/download-url`, { method: "POST", body: { variant }, signal }).then(result => ({ ...result, url: browserStorageUrl(result.url) })),
    uploadOrganization: async (orgId: string, kind: FileKind, file: File, signal?: AbortSignal): Promise<FileRead> => {
      return uploadPrivateFile(`/organizations/${orgId}/files/upload-requests`, kind, file, signal);
    },
  },
  auth: {
    register: (body: RegisterRequest) =>
      apiRequest<RegisterResponse>("/auth/register", { body, auth: false }),

    login: async (body: LoginRequest) => {
      const tokens = await apiRequest<TokenResponse>("/auth/login", { body, auth: false });
      setTokens(tokens);
      return tokens;
    },

    logout: async () => {
      // The backend revokes the session by refresh-token hash: the token
      // goes in the body, not the Authorization header.
      const refreshToken = getRefreshToken();
      try {
        if (refreshToken) {
          await apiRequest<void>("/auth/logout", {
            method: "POST",
            body: { refresh_token: refreshToken },
            auth: false,
          });
        }
      } finally {
        clearTokens();
      }
    },

    logoutAll: async () => {
      try {
        await apiRequest<MessageResponse>("/auth/logout-all", { method: "POST" });
      } finally {
        clearTokens();
      }
    },

    refresh: () => refreshTokens(),

    verifyEmail: (body: VerifyEmailRequest) =>
      apiRequest<VerifyEmailResponse>("/auth/verify-email", { body, auth: false }),

    resendVerification: (body: ResendVerificationRequest) =>
      apiRequest<MessageResponse>("/auth/resend-verification", { body, auth: false }),

    forgotPassword: (body: ForgotPasswordRequest) =>
      apiRequest<MessageResponse>("/auth/forgot-password", { body, auth: false }),

    resetPassword: (body: ResetPasswordRequest) =>
      apiRequest<MessageResponse>("/auth/reset-password", { body, auth: false }),

    changePassword: (body: { current_password: string; new_password: string }) =>
      apiRequest<MessageResponse>("/auth/change-password", { body }),

    changeEmail: (body: { current_password: string; new_email: string }) =>
      apiRequest<MessageResponse>("/auth/change-email", { body }),

    addRole: (body: { role: UserRole }) =>
      apiRequest<MessageResponse>("/auth/add-role", { body }),
  },

  users: {
    /** Full self view (Step 3: profile fields included). */
    me: (signal?: AbortSignal) => apiRequest<UserMeRead>("/users/me", { method: "GET", signal }),

    /** PATCH own profile; only fields present in `body` are changed. */
    updateMe: (body: UserUpdate) =>
      apiRequest<UserMeRead>("/users/me", { method: "PATCH", body }),

    readiness: (signal?: AbortSignal) =>
      apiRequest<TalentReadinessRead>("/users/me/readiness", { method: "GET", signal }),

    /** Latest data (erasure) request, or null when none exists. */
    deleteRequest: (signal?: AbortSignal) =>
      apiRequest<DeleteRequestRead | null>("/users/me/delete-request", {
        method: "GET",
        signal,
      }),

    /** Open a new erasure request; 409 CONFLICT when one is already open. */
    createDeleteRequest: () =>
      apiRequest<DeleteRequestRead>("/users/me/delete-request", { method: "POST" }),
  },

  hiringInsights: {
    dashboard: (org: string, signal?: AbortSignal) => apiRequest<components["schemas"]["HiringDashboard"]>(`/organizations/${org}/hiring/dashboard`, { signal }),
    analytics: (org: string, signal?: AbortSignal) => apiRequest<components["schemas"]["HiringAnalytics"]>(`/organizations/${org}/hiring/analytics`, { signal }),
    activity: (org: string, query: {limit?: number; offset?: number} = {}, signal?: AbortSignal) => apiRequest<components["schemas"]["app__schemas__employer_hiring__ActivityPage"]>(`/organizations/${org}/hiring/activity`, { query, signal }),
  },
  savedJobs: {
    list: (query: {limit?: number; offset?: number} = {}, signal?: AbortSignal) => apiRequest<components["schemas"]["SavedJobPage"]>("/saved-jobs", { query, signal }),
    get: (id: string, signal?: AbortSignal) => apiRequest<components["schemas"]["SavedJobRead"]>(`/saved-jobs/${id}`, { signal }),
    create: (body: components["schemas"]["SavedJobCreate"]) => apiRequest<components["schemas"]["SavedJobRead"]>("/saved-jobs", {method: "POST", body}),
    update: (id: string, body: components["schemas"]["SavedJobUpdate"]) => apiRequest<components["schemas"]["SavedJobRead"]>(`/saved-jobs/${id}`, {method: "PATCH", body}),
    delete: (id: string) => apiRequest<void>(`/saved-jobs/${id}`, {method: "DELETE"}),
  },
  jobAlerts: {
    list: (query: {limit?: number; offset?: number} = {}, signal?: AbortSignal) => apiRequest<components["schemas"]["JobAlertPage"]>("/job-alerts", { query, signal }),
    get: (id: string, signal?: AbortSignal) => apiRequest<components["schemas"]["JobAlertRead"]>(`/job-alerts/${id}`, { signal }),
    create: (body: components["schemas"]["JobAlertCreate"]) => apiRequest<components["schemas"]["JobAlertRead"]>("/job-alerts", {method: "POST", body}),
    update: (id: string, body: components["schemas"]["JobAlertUpdate"]) => apiRequest<components["schemas"]["JobAlertRead"]>(`/job-alerts/${id}`, {method: "PATCH", body}),
    delete: (id: string) => apiRequest<void>(`/job-alerts/${id}`, {method: "DELETE"}),
  },

  jobs: {
    list: (orgId: string, query?: JobListQuery, signal?: AbortSignal) =>
      apiRequest<JobPage>(`/organizations/${orgId}/jobs`, { query, signal }),
    summary: (orgId: string, signal?: AbortSignal) =>
      apiRequest<JobSummary>(`/organizations/${orgId}/jobs/summary`, { signal }),
    get: (orgId: string, jobId: string, signal?: AbortSignal) =>
      apiRequest<JobRead>(`/organizations/${orgId}/jobs/${jobId}`, { signal }),
    create: (orgId: string, body: JobCreate) =>
      apiRequest<JobRead>(`/organizations/${orgId}/jobs`, { method: "POST", body }),
    update: (orgId: string, jobId: string, body: JobUpdate) =>
      apiRequest<JobRead>(`/organizations/${orgId}/jobs/${jobId}`, { method: "PATCH", body }),
    publish: (orgId: string, jobId: string) =>
      apiRequest<JobRead>(`/organizations/${orgId}/jobs/${jobId}/publish`, { method: "POST", body: {} }),
    pause: (orgId: string, jobId: string) =>
      apiRequest<JobRead>(`/organizations/${orgId}/jobs/${jobId}/pause`, { method: "POST", body: {} }),
    close: (orgId: string, jobId: string) =>
      apiRequest<JobRead>(`/organizations/${orgId}/jobs/${jobId}/close`, { method: "POST", body: {} }),
    archive: (orgId: string, jobId: string) =>
      apiRequest<JobRead>(`/organizations/${orgId}/jobs/${jobId}/archive`, { method: "POST", body: {} }),
  },

  skills: {
    search: (opts: { q?: string; limit?: number; signal?: AbortSignal } = {}) =>
      apiRequest<SkillRead[]>("/skills", {
        method: "GET",
        query: { q: opts.q, limit: opts.limit },
        signal: opts.signal,
      }),
  },

  /**
   * Step 15d applicant side. Any active organization member may list (a
   * non-member gets 404); only owners/admins may submit (403 otherwise).
   * ``options`` says which types can be requested now and which documents
   * each needs. 409 VERIFICATION_PENDING / ALREADY_VERIFIED on conflicts.
   */
  verifications: {
    listMine: (query: { limit?: number; offset?: number } = {}, signal?: AbortSignal) =>
      apiRequest<MyVerificationPage>("/users/me/verifications", { query, signal }),
    submitMine: (body: VerificationCreate) =>
      apiRequest<MyVerification>("/users/me/verifications", { method: "POST", body }),
    listOrganization: (orgId: string, query: { limit?: number; offset?: number } = {}, signal?: AbortSignal) =>
      apiRequest<MyVerificationPage>(`/organizations/${orgId}/verifications`, { query, signal }),
    submitOrganization: (orgId: string, body: VerificationCreate) =>
      apiRequest<MyVerification>(`/organizations/${orgId}/verifications`, { method: "POST", body }),
  },
  /**
   * Step 15f: resolved moderation decisions about me, my reviews, or (with
   * ``organization_id``, owner/admin only: 404 non-member, 403 member/viewer)
   * my organization, each with its appeal; ``active_disputes`` only for an
   * organization.
   */
  moderationDecisions: {
    list: (
      query: { organization_id?: string; limit?: number; offset?: number } = {},
      signal?: AbortSignal,
    ) => apiRequest<MyDecisionPage>("/moderation/decisions", { query, signal }),
  },
  /** Step 15f: appeal a decision once (409 NOT_APPEALABLE / APPEAL_WINDOW_CLOSED / APPEAL_EXISTS). */
  appeals: {
    create: (body: AppealCreate) => apiRequest<MyAppeal>("/appeals", { method: "POST", body }),
  },
  /**
   * Step 15h: the public help centre. Published articles only (internal staff
   * runbooks are 404 here); readable without signing in.
   */
  help: {
    list: (query: HelpArticleQuery = {}, signal?: AbortSignal) =>
      apiRequest<HelpArticlePage>("/help/articles", { query: { ...query }, signal, auth: false }),
    get: (slug: string, signal?: AbortSignal) =>
      apiRequest<HelpArticleRead>(`/help/articles/${encodeURIComponent(slug)}`, { signal, auth: false }),
  },
  /**
   * Step 15h: my support tickets. Only my own tickets are visible (another
   * user's ticket is 404); staff replies carry no staff name and internal notes
   * never appear. Replying to a closed ticket is 409 INVALID_STATE.
   */
  support: {
    categories: (signal?: AbortSignal) => apiRequest<TicketCategoryList>("/support/categories", { signal }),
    list: (query: MyTicketQuery = {}, signal?: AbortSignal) =>
      apiRequest<MyTicketPage>("/support/tickets", { query: { ...query }, signal }),
    get: (id: string, signal?: AbortSignal) => apiRequest<MyTicketDetail>(`/support/tickets/${id}`, { signal }),
    create: (body: TicketCreate) => apiRequest<MyTicketDetail>("/support/tickets", { method: "POST", body }),
    reply: (id: string, body: TicketReply) =>
      apiRequest<MyTicketDetail>(`/support/tickets/${id}/messages`, { method: "POST", body }),
  },
  /** Step 15i: current consent notices with my latest decision; deciding appends a new row. */
  consents: {
    list: (query: { language?: string } = {}, signal?: AbortSignal) =>
      apiRequest<MyConsentList>("/consents", { query: { ...query }, signal }),
    decide: (id: string, body: ConsentDecision) =>
      apiRequest<MyConsentItem>(`/consents/${id}`, { method: "POST", body }),
  },
  organizations: {
    /** Orgs where I am an active member (with my_role). */
    mine: (signal?: AbortSignal) =>
      apiRequest<OrganizationRead[]>("/organizations/mine", { method: "GET", signal }),

    /** Create; caller must hold the matching role (startup/employer/investor). */
    create: (body: OrganizationCreate) =>
      apiRequest<OrganizationRead>("/organizations", { method: "POST", body }),

    get: (orgId: string, signal?: AbortSignal) =>
      apiRequest<OrganizationRead>(`/organizations/${orgId}`, { method: "GET", signal }),

    /** Owner/admin patch. */
    update: (orgId: string, body: OrganizationUpdate) =>
      apiRequest<OrganizationRead>(`/organizations/${orgId}`, { method: "PATCH", body }),

    /**
     * Paginated member list (Step 3d item 10). Filtering, sorting and paging
     * happen in SQL, not in the browser.
     */
    members: (
      orgId: string,
      query?: MemberListQuery,
      signal?: AbortSignal,
    ) =>
      apiRequest<MemberPage>(`/organizations/${orgId}/members`, {
        method: "GET",
        query,
        signal,
      }),

    /** Team counters, including the real open-job count from Step 7a. */
    teamSummary: (orgId: string, signal?: AbortSignal) =>
      apiRequest<TeamSummary>(`/organizations/${orgId}/team/summary`, {
        method: "GET",
        signal,
      }),

    /**
     * The permission matrix the page renders (Step 3d item 7). Public to any
     * authenticated caller, so the "Roles at a glance" text can never drift
     * from the rules the API actually enforces.
     */
    permissions: (signal?: AbortSignal) =>
      apiRequest<PermissionMatrix>("/organizations/permissions", { method: "GET", signal }),

    updateMember: (orgId: string, userId: string, body: MemberUpdate) =>
      apiRequest<MemberRead>(`/organizations/${orgId}/members/${userId}`, {
        method: "PATCH",
        body,
      }),

    removeMember: (orgId: string, userId: string) =>
      apiRequest<void>(`/organizations/${orgId}/members/${userId}`, { method: "DELETE" }),

    /** Step 3d item 1: access ends immediately, history stays. */
    deactivateMember: (orgId: string, userId: string) =>
      apiRequest<MemberRead>(`/organizations/${orgId}/members/${userId}/deactivate`, {
        method: "POST",
      }),

    reactivateMember: (orgId: string, userId: string) =>
      apiRequest<MemberRead>(`/organizations/${orgId}/members/${userId}/reactivate`, {
        method: "POST",
      }),

    /** Item 4: one transaction, all-or-nothing. */
    bulkMemberAction: (orgId: string, body: BulkMemberAction) =>
      apiRequest<BulkMemberResult>(`/organizations/${orgId}/members/bulk`, {
        method: "POST",
        body,
      }),

    /** Item 9: server-built CSV, owner/admin only. Returns the raw text. */
    exportMembersCsv: (orgId: string, signal?: AbortSignal) =>
      apiRequestText(`/organizations/${orgId}/members/export`, { signal }),

    transferOwnership: (orgId: string, userId: string) =>
      apiRequest<MemberRead[]>(`/organizations/${orgId}/transfer-ownership`, {
        method: "POST",
        body: { user_id: userId },
      }),

    /** Owner/admin invite; the accept link is emailed and `token` returned once. */
    createInvite: (orgId: string, body: InviteCreate) =>
      apiRequest<InviteRead>(`/organizations/${orgId}/invites`, { method: "POST", body }),

    invites: (orgId: string, signal?: AbortSignal) =>
      apiRequest<InviteRead[]>(`/organizations/${orgId}/invites`, { method: "GET", signal }),

    /** Item 2: issues a NEW token, so the old accept link stops working. */
    resendInvite: (orgId: string, inviteId: string) =>
      apiRequest<InviteRead>(`/organizations/${orgId}/invites/${inviteId}/resend`, {
        method: "POST",
      }),

    /** Item 4 for invites: all-or-nothing. */
    bulkRevokeInvites: (orgId: string, body: BulkInviteRevoke) =>
      apiRequest<BulkInviteResult>(`/organizations/${orgId}/invites/bulk-revoke`, {
        method: "POST",
        body,
      }),

    revokeInvite: (orgId: string, inviteId: string) =>
      apiRequest<void>(`/organizations/${orgId}/invites/${inviteId}`, { method: "DELETE" }),
  },

  invites: {
    /** Accept as the invited user (email must match). */
    accept: (token: string) =>
      apiRequest<OrganizationRead>(`/invites/${token}/accept`, { method: "POST" }),
  },

  talentProfile: {
    /** Null until the candidate saves once. */
    me: (signal?: AbortSignal) =>
      apiRequest<TalentProfileRead | null>("/talent-profile/me", { method: "GET", signal }),

    /** Upsert; `skills` is a replace-set of names. */
    updateMe: (body: TalentProfileUpdate) =>
      apiRequest<TalentProfileRead>("/talent-profile/me", { method: "PATCH", body }),
  },

  mentorProfile: {
    me: (signal?: AbortSignal) =>
      apiRequest<MentorProfileRead | null>("/mentor-profile/me", { method: "GET", signal }),

    updateMe: (body: MentorProfileUpdate) =>
      apiRequest<MentorProfileRead>("/mentor-profile/me", { method: "PATCH", body }),
  },

  /**
   * Step 8a: the read-only mentor directory. Any signed-in user may browse;
   * `suggestions` additionally needs an organization the caller belongs to.
   */
  mentors: {
    /** Filters/sorts are whitelisted server-side; unknown values are a 422. */
    list: (query: MentorListQuery = {}, signal?: AbortSignal) =>
      apiRequest<MentorDirectoryPage>("/mentors", { method: "GET", query, signal }),

    /** By public handle, never the user UUID. A hidden mentor is a 404. */
    get: (handle: string, signal?: AbortSignal) =>
      apiRequest<MentorDirectoryDetail>(`/mentors/${encodeURIComponent(handle)}`, {
        method: "GET",
        signal,
      }),

    /**
     * Ranked suggestions for one startup (active members only; 403 otherwise).
     * Each item carries `match_reasons` built from fields that actually
     * matched — there is no stored match score.
     */
    suggestions: (
      orgId: string,
      query: { limit?: number; offset?: number } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<MentorSuggestionPage>(
        `/organizations/${orgId}/mentor-suggestions`,
        { method: "GET", query, signal },
      ),
  },

  /**
   * Step 5h discovery: the signed-in startup directory. A mentor's roles
   * widen what they see, which is exactly the audience `/mentor/discover`
   * needs, so it reuses this read instead of growing a second one.
   */
  startups: {
    /** `GET /startups` — filters/sorts are whitelisted server-side. */
    discover: (query: HiringStartupQuery = {}, signal?: AbortSignal) =>
      apiRequest<StartupDiscoveryPage>("/startups", { method: "GET", query, signal }),

    /** `GET /startups/{identifier}` — full discoverable profile for signed-in viewers. */
    get: (identifier: string, signal?: AbortSignal) =>
      apiRequest<StartupDiscoveryDetail>(`/startups/${encodeURIComponent(identifier)}`, {
        method: "GET",
        signal,
      }),

    /** `GET /public/startups` — the same read, anonymously, public rows only. */
    discoverPublic: (query: HiringStartupQuery = {}, signal?: AbortSignal) =>
      apiRequest<StartupDiscoveryPage>("/public/startups", {
        method: "GET",
        query,
        signal,
        auth: false,
      }),
  },

  startupProfile: {
    /** Member shape; created on demand for a startup org (Step 5a). */
    get: (orgId: string, signal?: AbortSignal) =>
      apiRequest<StartupProfileRead>(`/organizations/${orgId}/startup-profile`, {
        method: "GET",
        signal,
      }),

    /** Owner/admin/member patch (viewer -> 403); server-owned fields 422. */
    update: (orgId: string, body: StartupProfileUpdate) =>
      apiRequest<StartupProfileRead>(`/organizations/${orgId}/startup-profile`, {
        method: "PATCH",
        body,
      }),

    /** Public/preview shape with visibility + visible_to_public flags. */
    preview: (orgId: string, signal?: AbortSignal) =>
      apiRequest<StartupProfilePublicRead>(
        `/organizations/${orgId}/startup-profile/preview`,
        { method: "GET", signal },
      ),
  },

  milestones: {
    /** Paginated list; whitelisted sort/order/status (Step 5b). */
    list: (
      orgId: string,
      query?: {
        limit?: number;
        offset?: number;
        sort?: "target_date" | "created_at" | "name" | "status";
        order?: "asc" | "desc";
        status?: MilestoneStatus;
      },
      signal?: AbortSignal,
    ) =>
      apiRequest<MilestonePage>(`/organizations/${orgId}/milestones`, {
        method: "GET",
        query,
        signal,
      }),

    get: (orgId: string, milestoneId: string, signal?: AbortSignal) =>
      apiRequest<MilestoneRead>(
        `/organizations/${orgId}/milestones/${milestoneId}`,
        { method: "GET", signal },
      ),

    /** Owner/admin/member create (viewer -> 403). Owner defaults to the caller. */
    create: (orgId: string, body: MilestoneCreate) =>
      apiRequest<MilestoneRead>(`/organizations/${orgId}/milestones`, {
        method: "POST",
        body,
      }),

    /** Owner/admin/member patch (viewer -> 403); server fields 422. */
    update: (orgId: string, milestoneId: string, body: MilestoneUpdate) =>
      apiRequest<MilestoneRead>(
        `/organizations/${orgId}/milestones/${milestoneId}`,
        { method: "PATCH", body },
      ),

    /** Soft delete (owner/admin/member; viewer -> 403). */
    remove: (orgId: string, milestoneId: string) =>
      apiRequest<void>(`/organizations/${orgId}/milestones/${milestoneId}`, {
        method: "DELETE",
      }),
  },

  tasks: {
    /** Paginated list; whitelisted sort/order and the 5c filters (AND-combined). */
    list: (
      orgId: string,
      query?: TaskListQuery & { limit?: number; offset?: number },
      signal?: AbortSignal,
    ) =>
      apiRequest<TaskPage>(`/organizations/${orgId}/tasks`, {
        method: "GET",
        query,
        signal,
      }),

    /**
     * Every task in the org, following the server's own pagination until
     * `total` is reached (limit caps at 100 per request). The board needs the
     * whole set, and this never silently truncates.
     */
    async listAll(
      orgId: string,
      query?: TaskListQuery,
      signal?: AbortSignal,
    ): Promise<TaskRead[]> {
      const pageSize = 100;
      const first = await apiRequest<TaskPage>(`/organizations/${orgId}/tasks`, {
        method: "GET",
        query: { ...query, limit: pageSize, offset: 0 },
        signal,
      });
      const items = [...first.items];
      while (items.length < first.total) {
        const next = await apiRequest<TaskPage>(`/organizations/${orgId}/tasks`, {
          method: "GET",
          query: { ...query, limit: pageSize, offset: items.length },
          signal,
        });
        if (next.items.length === 0) break; // defensive: never loop forever
        items.push(...next.items);
      }
      return items;
    },

    get: (orgId: string, taskId: string, signal?: AbortSignal) =>
      apiRequest<TaskRead>(`/organizations/${orgId}/tasks/${taskId}`, {
        method: "GET",
        signal,
      }),

    /** Owner/admin/member create (viewer -> 403). Always starts in `todo`. */
    create: (orgId: string, body: TaskCreate) =>
      apiRequest<TaskRead>(`/organizations/${orgId}/tasks`, { method: "POST", body }),

    /** Fields only; status/completed_at/display_order go through `move`. */
    update: (orgId: string, taskId: string, body: TaskUpdate) =>
      apiRequest<TaskRead>(`/organizations/${orgId}/tasks/${taskId}`, {
        method: "PATCH",
        body,
      }),

    /**
     * The only writer of status / completed_at / display_order.
     * Pass `status` and/or one anchor (`before_id` XOR `after_id`).
     */
    move: (orgId: string, taskId: string, body: TaskMove) =>
      apiRequest<TaskRead>(`/organizations/${orgId}/tasks/${taskId}/move`, {
        method: "PATCH",
        body,
      }),

    /** Soft delete (owner/admin/member; viewer -> 403). */
    remove: (orgId: string, taskId: string) =>
      apiRequest<void>(`/organizations/${orgId}/tasks/${taskId}`, { method: "DELETE" }),
  },

  /** Step 5d: the org's label catalogue. Managing it is owner/admin. */
  taskLabels: {
    /** Any active member reads the catalogue (viewer included). */
    list: (
      orgId: string,
      query: { limit?: number; offset?: number; sort?: "name" | "created_at"; order?: "asc" | "desc"; q?: string } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<TaskLabelPage>(`/organizations/${orgId}/task-labels`, {
        method: "GET",
        query,
        signal,
      }),

    /**
     * Owner/admin only (viewer and member -> 403). A name already used in
     * any casing is a 409 `LABEL_NAME_TAKEN` on the name field.
     */
    create: (orgId: string, body: TaskLabelCreate) =>
      apiRequest<TaskLabelRead>(`/organizations/${orgId}/task-labels`, {
        method: "POST",
        body,
      }),

    /** Owner/admin rename or recolour; a foreign label id is 404. */
    update: (orgId: string, labelId: string, body: TaskLabelUpdate) =>
      apiRequest<TaskLabelRead>(`/organizations/${orgId}/task-labels/${labelId}`, {
        method: "PATCH",
        body,
      }),

    /** Owner/admin hard delete; links cascade, tasks survive. */
    remove: (orgId: string, labelId: string) =>
      apiRequest<void>(`/organizations/${orgId}/task-labels/${labelId}`, {
        method: "DELETE",
      }),

    /**
     * Replace-set for one task: the body is the complete set it should
     * carry afterwards, so attach and detach are one idempotent call.
     * Member+ (viewer -> 403); a label from another org is a 422.
     */
    setForTask: (orgId: string, taskId: string, body: TaskLabelSet) =>
      apiRequest<TaskLabelRead[]>(`/organizations/${orgId}/tasks/${taskId}/labels`, {
        method: "PUT",
        body,
      }),
  },

  /** Step 5d: flat task comments (threading/mentions arrive in Step 11). */
  taskComments: {
    /** Any active member reads the task's live comments, oldest first. */
    list: (
      orgId: string,
      taskId: string,
      query: { limit?: number; offset?: number } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<TaskCommentPage>(
        `/organizations/${orgId}/tasks/${taskId}/comments`,
        { method: "GET", query, signal },
      ),

    /** Member+ (viewer -> 403); rate-limited per actor (429). */
    create: (orgId: string, taskId: string, body: TaskCommentCreate) =>
      apiRequest<TaskCommentRead>(
        `/organizations/${orgId}/tasks/${taskId}/comments`,
        { method: "POST", body },
      ),

    /** The author only; anyone else (owners included) gets 403. */
    update: (orgId: string, taskId: string, commentId: string, body: TaskCommentUpdate) =>
      apiRequest<TaskCommentRead>(
        `/organizations/${orgId}/tasks/${taskId}/comments/${commentId}`,
        { method: "PATCH", body },
      ),

    /** The author, or an owner/admin. Soft delete; a repeat delete is 404. */
    remove: (orgId: string, taskId: string, commentId: string) =>
      apiRequest<void>(
        `/organizations/${orgId}/tasks/${taskId}/comments/${commentId}`,
        { method: "DELETE" },
      ),
  },

  /** Step 5g: the whole startup dashboard in one read-only call. */
  dashboard: {
    /**
     * Any active member (viewer included). Cards with no data source are
     * named in `unavailable`; money is withheld from viewers and named in
     * `restricted` — render those as absent, never as zero.
     */
    summary: (orgId: string, signal?: AbortSignal) =>
      apiRequest<DashboardSummary>(`/organizations/${orgId}/dashboard-summary`, {
        method: "GET",
        signal,
      }),
  },

  readiness: {
    /**
     * The six reference criteria (any authenticated caller). The board below
     * returns the same rows merged with this org's state, so pages normally
     * need only `board`; this endpoint is for checklists without an org.
     */
    criteria: (signal?: AbortSignal) =>
      apiRequest<ReadinessCriterionRead[]>("/readiness/criteria", {
        method: "GET",
        signal,
      }),

    /**
     * Criteria + this org's state + the score summary in one read.
     * Any active member (viewer included) may read. The server creates the
     * `not_started` rows on this read (5f plan D5), so the ids returned here
     * are always safe to link a task to.
     */
    board: (orgId: string, signal?: AbortSignal) =>
      apiRequest<ReadinessBoard>(`/organizations/${orgId}/readiness`, {
        method: "GET",
        signal,
      }),

    /** One item (any active member). */
    item: (orgId: string, criterionId: string, signal?: AbortSignal) =>
      apiRequest<ReadinessItem>(
        `/organizations/${orgId}/readiness/${criterionId}`,
        { method: "GET", signal },
      ),

    /** Evidence/notes only (owner/admin/member; viewer -> 403). */
    update: (orgId: string, criterionId: string, body: ReadinessUpdate) =>
      apiRequest<ReadinessItem>(
        `/organizations/${orgId}/readiness/${criterionId}`,
        { method: "PATCH", body },
      ),

    /** Send for review; 422 with `loc: ["body","evidence"]` when empty. */
    submit: (orgId: string, criterionId: string) =>
      apiRequest<ReadinessItem>(
        `/organizations/${orgId}/readiness/${criterionId}/submit`,
        { method: "POST" },
      ),

    /** Take a submitted item back (409 unless it is `submitted`). */
    withdraw: (orgId: string, criterionId: string) =>
      apiRequest<ReadinessItem>(
        `/organizations/${orgId}/readiness/${criterionId}/withdraw`,
        { method: "POST" },
      ),

    /**
     * `POST /mentorships/{id}/readiness/{criterion_id}/sign-off` (Step 8f).
     *
     * The mentor ON that row, and only while it is `active` (409 otherwise).
     * Every startup member — the owner included — gets 403, which is what
     * makes self-sign-off impossible. Independent of the admin route below.
     */
    mentorSignOff: (mentorshipId: string, criterionId: string) =>
      apiRequest<ReadinessItem>(
        `/mentorships/${mentorshipId}/readiness/${criterionId}/sign-off`,
        { method: "POST" },
      ),

    /** `POST …/revoke` — only the sign-off that came through this row (409). */
    mentorRevoke: (mentorshipId: string, criterionId: string) =>
      apiRequest<ReadinessItem>(
        `/mentorships/${mentorshipId}/readiness/${criterionId}/revoke`,
        { method: "POST" },
      ),

    /**
     * Admin console only (Step 15a): needs an admin session at manager level
     * or above, so it goes through the admin token, never the user token.
     */
    signOff: (orgId: string, criterionId: string) =>
      adminRequest<ReadinessItem>(
        `/organizations/${orgId}/readiness/${criterionId}/sign-off`,
        { method: "POST" },
      ),

    /** Admin console only (manager+); the reason is required and stored in `notes`. */
    reject: (orgId: string, criterionId: string, body: ReadinessReject) =>
      adminRequest<ReadinessItem>(
        `/organizations/${orgId}/readiness/${criterionId}/reject`,
        { method: "POST", body },
      ),
  },

  stage: {
    /**
     * Current stage, when it started, and this stage's exit-criteria
     * roll-up (Step 5i). `readiness_pct` is the cached 5f score and is
     * null until readiness has scored the org — render it as unknown,
     * never as zero.
     */
    summary: (orgId: string, signal?: AbortSignal) =>
      apiRequest<StageSummary>(`/organizations/${orgId}/stage`, {
        method: "GET",
        signal,
      }),

    /**
     * Change the stage (owner/admin/member; viewer -> 403). The backend
     * records the history row in the same transaction.
     */
    change: (orgId: string, body: StageChange) =>
      apiRequest<StageSummary>(`/organizations/${orgId}/stage`, {
        method: "PATCH",
        body,
      }),

    /** Stage change history, newest first. */
    history: (
      orgId: string,
      query: { limit?: number; offset?: number } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<StageHistoryPage>(`/organizations/${orgId}/stage/history`, {
        method: "GET",
        query: { limit: query.limit, offset: query.offset },
        signal,
      }),

    /**
     * Exit criteria for ONE stage, each with this org's state. The items
     * are `startup_readiness` rows, so they carry the same evidence and
     * sign-off fields the readiness page uses (5i D1: one source of truth).
     */
    criteria: (orgId: string, stage: StartupStage, signal?: AbortSignal) =>
      apiRequest<StageCriteriaBoard>(
        `/organizations/${orgId}/stage/${stage}/criteria`,
        { method: "GET", signal },
      ),

    /** Tools for a stage, merged with this org's saved progress. */
    tools: (orgId: string, stage: StartupStage, signal?: AbortSignal) =>
      apiRequest<StageToolBoard>(`/organizations/${orgId}/stage/tools`, {
        method: "GET",
        query: { stage },
        signal,
      }),

    /** One tool. */
    tool: (orgId: string, toolKey: string, signal?: AbortSignal) =>
      apiRequest<StageToolRead>(
        `/organizations/${orgId}/stage/tools/${toolKey}`,
        { method: "GET", signal },
      ),

    /**
     * Save tool progress/notes (owner/admin/member; viewer -> 403). The
     * backend reconciles status and progress, so `done` always stores 100
     * and `not_started` always stores 0.
     */
    updateTool: (orgId: string, toolKey: string, body: StageToolUpdate) =>
      apiRequest<StageToolRead>(
        `/organizations/${orgId}/stage/tools/${toolKey}`,
        { method: "PATCH", body },
      ),
  },

  metrics: {
    /**
     * Latest value per key (any active member, viewer included). `missing`
     * lists the keys with no data yet, so a card can show an honest empty
     * state instead of 0.
     */
    latest: (orgId: string, signal?: AbortSignal) =>
      apiRequest<MetricLatestRead>(`/organizations/${orgId}/metrics/latest`, {
        method: "GET",
        signal,
      }),

    /** One key's history, newest period first: the trend/revenue charts. */
    history: (
      orgId: string,
      metricKey: MetricKey,
      query: { limit?: number; offset?: number } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<MetricHistory>(`/organizations/${orgId}/metrics/${metricKey}/history`, {
        method: "GET",
        query: { limit: query.limit, offset: query.offset },
        signal,
      }),

    /** Paginated list with filters; `period_from`/`period_to` are inclusive. */
    list: (orgId: string, query: MetricListQuery = {}, signal?: AbortSignal) =>
      apiRequest<MetricPage>(`/organizations/${orgId}/metrics`, {
        method: "GET",
        query: {
          metric_key: query.metric_key,
          period_from: query.period_from,
          period_to: query.period_to,
          limit: query.limit,
          offset: query.offset,
        },
        signal,
      }),

    /**
     * Upsert one (key, period). Owner/admin/member; a viewer gets 403. The
     * server writes `source`; a client-sent `source` is a 422, and a
     * verified row is a 409 rather than being overwritten.
     */
    upsert: (orgId: string, body: MetricUpsert) =>
      apiRequest<MetricRead>(`/organizations/${orgId}/metrics`, {
        method: "PUT",
        body,
      }),

    /** Hard delete a mistaken entry (owner/admin/member; 404 if not ours). */
    remove: (orgId: string, metricId: string) =>
      apiRequest<void>(`/organizations/${orgId}/metrics/${metricId}`, {
        method: "DELETE",
      }),
  },

  notificationPreferences: {
    get: (signal?: AbortSignal) =>
      apiRequest<NotificationPreferenceRead>("/users/me/notification-preferences", {
        method: "GET",
        signal,
      }),
    update: (items: NotificationPreferenceUpdate["items"]) =>
      apiRequest<NotificationPreferenceRead>("/users/me/notification-preferences", {
        method: "PATCH",
        body: { items },
      }),
  },

  publicApi: {
    organization: (slug: string, signal?: AbortSignal) =>
      apiRequest<OrganizationPublicRead>(`/public/organizations/${slug}`, {
        method: "GET",
        auth: false,
        signal,
      }),
    talent: (handle: string, signal?: AbortSignal) =>
      apiRequest<Record<string, unknown>>(`/public/talent/${handle}`, {
        method: "GET",
        auth: false,
        signal,
      }),
    mentor: (handle: string, signal?: AbortSignal) =>
      apiRequest<Record<string, unknown>>(`/public/mentors/${handle}`, {
        method: "GET",
        auth: false,
        signal,
      }),

    /** Visibility-gated startup profile; non-public profiles 404 (Step 5a). */
    startup: (slug: string, signal?: AbortSignal) =>
      apiRequest<StartupProfilePublicRead>(`/public/startups/${slug}`, {
        method: "GET",
        auth: false,
        signal,
      }),
  },

  /**
   * Analytics Business tab (Step 5k).
   *
   * One call answers the tab: reported KPIs carry their source, derived
   * figures (LTV:CAC, payback, net burn) are computed server-side, and
   * anything uncomputable is absent and named in `missing` — never 0.
   */
  analytics: {
    /**
     * `GET /organizations/{id}/analytics/business` — any active member
     * (viewer included). Read-only; values are entered through
     * `api.metrics.upsert`, which 5e already wired.
     */
    business: (orgId: string, signal?: AbortSignal) =>
      apiRequest<BusinessAnalytics>(
        `/organizations/${orgId}/analytics/business`,
        { method: "GET", signal },
      ),
  },

  /**
   * Market tab (Step 5l): market size and competitors.
   *
   * Market size is an upsert keyed by (metric, scenario), so saving the
   * same figure twice edits it. Reads are open to any active member;
   * writes need owner/admin/member (viewer gets 403).
   */
  market: {
    /** `GET /market-size` — every stored figure plus the pairs missing. */
    board: (orgId: string, signal?: AbortSignal) =>
      apiRequest<MarketSizeBoard>(`/organizations/${orgId}/market-size`, {
        method: "GET",
        signal,
      }),

    /** `PUT /market-size` — upsert one (metric, scenario) figure. */
    upsert: (orgId: string, payload: MarketSizeUpsert) =>
      apiRequest<MarketSizeRead>(`/organizations/${orgId}/market-size`, {
        method: "PUT",
        body: payload,
      }),

    /** `DELETE /market-size/{entryId}` — remove a figure. */
    remove: (orgId: string, entryId: string) =>
      apiRequest<void>(`/organizations/${orgId}/market-size/${entryId}`, {
        method: "DELETE",
      }),

    /** `GET /competitors` — paginated, live competitors only. */
    competitors: (
      orgId: string,
      query: { type?: CompetitorType; limit?: number; offset?: number } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<CompetitorPage>(`/organizations/${orgId}/competitors`, {
        method: "GET",
        query,
        signal,
      }),

    /** `POST /competitors` — a duplicate name in this org is a 409. */
    createCompetitor: (orgId: string, payload: CompetitorCreate) =>
      apiRequest<CompetitorRead>(`/organizations/${orgId}/competitors`, {
        method: "POST",
        body: payload,
      }),

    /** `PATCH /competitors/{id}` — only the fields sent change. */
    updateCompetitor: (
      orgId: string,
      competitorId: string,
      payload: CompetitorUpdate,
    ) =>
      apiRequest<CompetitorRead>(
        `/organizations/${orgId}/competitors/${competitorId}`,
        { method: "PATCH", body: payload },
      ),

    /** `DELETE /competitors/{id}` — soft delete, so it can be re-added. */
    deleteCompetitor: (orgId: string, competitorId: string) =>
      apiRequest<void>(
        `/organizations/${orgId}/competitors/${competitorId}`,
        { method: "DELETE" },
      ),
  },

  /**
   * Step 8b: mentorship requests and engagements.
   *
   * One resource, two sides. `viewer_side` on every row says which side the
   * caller is on, so the UI never has to compare user ids. An outsider gets
   * 404 (not 403) — the API will not confirm a mentorship exists.
   */
  mentorships: {
    /**
     * `GET /mentorships` — my mentorships on one side. A mentor lists with
     * `side: "mentor"`; a startup member with `side: "startup"`.
     */
    list: (query: MentorshipListQuery = {}, signal?: AbortSignal) =>
      apiRequest<MentorshipPage>("/mentorships", { method: "GET", query, signal }),

    /** `GET /mentorships/{id}` — participant only; otherwise 404. */
    get: (mentorshipId: string, signal?: AbortSignal) =>
      apiRequest<MentorshipRead>(`/mentorships/${mentorshipId}`, {
        method: "GET",
        signal,
      }),

    /**
     * `POST /organizations/{orgId}/mentorships` — a startup asks a mentor.
     * Owner/admin/member (viewer 403). 409 when the mentor is not accepting
     * or a mentorship already exists.
     */
    create: (orgId: string, body: MentorshipCreate) =>
      apiRequest<MentorshipRead>(`/organizations/${orgId}/mentorships`, {
        method: "POST",
        body,
      }),

    /** `PATCH /mentorships/{id}` — the startup revises a pending request. */
    update: (mentorshipId: string, body: MentorshipUpdate) =>
      apiRequest<MentorshipRead>(`/mentorships/${mentorshipId}`, {
        method: "PATCH",
        body,
      }),

    /** `POST …/accept` — mentor only; 409 unless the row is `requested`. */
    accept: (mentorshipId: string, body: MentorshipStateChange = {}) =>
      apiRequest<MentorshipRead>(`/mentorships/${mentorshipId}/accept`, {
        method: "POST",
        body,
      }),

    /** `POST …/decline` — mentor only. */
    decline: (mentorshipId: string, body: MentorshipStateChange = {}) =>
      apiRequest<MentorshipRead>(`/mentorships/${mentorshipId}/decline`, {
        method: "POST",
        body,
      }),

    /** `POST …/cancel` — either side withdraws. */
    cancel: (mentorshipId: string, body: MentorshipStateChange = {}) =>
      apiRequest<MentorshipRead>(`/mentorships/${mentorshipId}/cancel`, {
        method: "POST",
        body,
      }),

    /** `POST …/end` — either side completes the engagement. */
    end: (mentorshipId: string, body: MentorshipEnd = {}) =>
      apiRequest<MentorshipRead>(`/mentorships/${mentorshipId}/end`, {
        method: "POST",
        body,
      }),

    /** `POST …/pause` — either side; 409 unless `active`. */
    pause: (mentorshipId: string, body: MentorshipStateChange = {}) =>
      apiRequest<MentorshipRead>(`/mentorships/${mentorshipId}/pause`, {
        method: "POST",
        body,
      }),

    /** `POST …/resume` — either side; 409 unless `paused`. */
    resume: (mentorshipId: string, body: MentorshipStateChange = {}) =>
      apiRequest<MentorshipRead>(`/mentorships/${mentorshipId}/resume`, {
        method: "POST",
        body,
      }),

    /**
     * `GET /mentor/startups` — the mentor's own startups, every status.
     * Mentors only; the mentor workspace's "My startups" page reads this.
     */
    mentorStartups: (
      query: { limit?: number; offset?: number } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<MentorshipPage>("/mentor/startups", { method: "GET", query, signal }),
  },

  /**
   * Step 8c: a mentor's weekly availability.
   *
   * The read returns local wall-clock windows plus the IANA zone; only
   * `slots` returns concrete bookable instants, and those are the only thing
   * a session may be booked against.
   */
  availability: {
    /** `GET /mentor/availability` — my week. */
    mine: (signal?: AbortSignal) =>
      apiRequest<AvailabilityWeekRead>("/mentor/availability", {
        method: "GET",
        signal,
      }),

    /** `GET /mentor/availability/slots` — my concrete bookable slots (regardless of handle/visibility). */
    mySlots: (query: { from?: string; days?: number } = {}, signal?: AbortSignal) =>
      apiRequest<BookableSlotsRead>("/mentor/availability/slots", {
        method: "GET",
        query,
        signal,
      }),

    /**
     * `PUT /mentor/availability` — atomic weekly replace. `slots: []` clears
     * the week; the overlap checks run before anything is deleted.
     */
    replaceWeek: (body: AvailabilityWeekIn) =>
      apiRequest<AvailabilityWeekRead>("/mentor/availability", {
        method: "PUT",
        body,
      }),

    /** `POST /mentor/availability` — add one window; 409 on overlap. */
    addSlot: (body: AvailabilitySlotIn) =>
      apiRequest<AvailabilitySlotRead>("/mentor/availability", {
        method: "POST",
        body,
      }),

    /** `DELETE /mentor/availability/{slotId}` — 404 if not mine. */
    removeSlot: (slotId: string) =>
      apiRequest<void>(`/mentor/availability/${slotId}`, { method: "DELETE" }),

    /**
     * `GET /mentors/{handle}/slots` — concrete free instants, computed from
     * the weekly template minus booked sessions. This is the ONLY source the
     * scheduling picker may offer, so a client can never book a taken slot.
     */
    slots: (
      handle: string,
      query: { from?: string; days?: number } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<BookableSlotsRead>(
        `/mentors/${encodeURIComponent(handle)}/slots`,
        { method: "GET", query, signal },
      ),

    /** `GET /mentors/{handle}/availability` — another mentor's published week. */
    mentorWeek: (handle: string, signal?: AbortSignal) =>
      apiRequest<AvailabilityWeekRead>(
        `/mentors/${encodeURIComponent(handle)}/availability`,
        { method: "GET", signal },
      ),
  },

  /**
   * Step 8e: mentor deliverables.
   *
   * Read authorization is "any active member of the startup, viewer
   * included"; writes are the mentor on the row, and the assignee may only
   * move `status`/`evidence`. `can_edit` is computed server-side, so the UI
   * never re-derives permission from ids.
   */
  deliverables: {
    /** `GET /mentorships/{id}/deliverables` — one engagement's work. */
    list: (
      mentorshipId: string,
      query: DeliverableListQuery = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<DeliverablePage>(`/mentorships/${mentorshipId}/deliverables`, {
        method: "GET",
        query: query as Record<string, string | number | boolean | undefined>,
        signal,
      }),

    /** `GET /deliverables/{id}` — member of the startup, else 404. */
    get: (deliverableId: string, signal?: AbortSignal) =>
      apiRequest<DeliverableRead>(`/deliverables/${deliverableId}`, {
        method: "GET",
        signal,
      }),

    /** `POST /mentorships/{id}/deliverables` — mentor on the row only. */
    create: (mentorshipId: string, body: DeliverableCreate) =>
      apiRequest<DeliverableRead>(`/mentorships/${mentorshipId}/deliverables`, {
        method: "POST",
        body,
      }),

    /**
     * `PATCH /deliverables/{id}` — mentor edits anything; the assignee may
     * only send `status`/`evidence` (403 otherwise). Illegal transitions are
     * 422 with `loc: ["body","status"]`.
     */
    update: (deliverableId: string, body: DeliverableUpdate) =>
      apiRequest<DeliverableRead>(`/deliverables/${deliverableId}`, {
        method: "PATCH",
        body,
      }),

    /** `DELETE /deliverables/{id}` — soft delete, mentor on the row. */
    remove: (deliverableId: string) =>
      apiRequest<void>(`/deliverables/${deliverableId}`, { method: "DELETE" }),


  },

  /**
   * Step 8h: the mentor's own earnings. Read-only — rows are created by
   * completing a paid session, and payouts belong to Step 14f.
   */
  earnings: {
    /** `GET /mentor/earnings` — mine only, newest first. */
    list: (query: EarningListQuery = {}, signal?: AbortSignal) =>
      apiRequest<EarningPage>("/mentor/earnings", {
        method: "GET",
        query: query as Record<string, string | number | boolean | undefined>,
        signal,
      }),

    /** `GET /mentor/earnings/summary` — the four dashboard totals. */
    summary: (signal?: AbortSignal) =>
      apiRequest<EarningSummary>("/mentor/earnings/summary", {
        method: "GET",
        signal,
      }),
  },

  /**
   * Step 9a: a startup's fundraising rounds.
   *
   * Reads are open to any active member (viewer included); writes need
   * owner/admin/member (viewer gets 403). A foreign round id is a 404 (the
   * API will not confirm another org's round exists). `committed_amount`
   * is server-only in 9a and `status` changes only through `changeStatus`.
   */
  fundingRounds: {
    /** `GET /organizations/{orgId}/funding-rounds` — newest first. */
    list: (
      orgId: string,
      query?: FundingRoundListQuery,
      signal?: AbortSignal,
    ) =>
      apiRequest<FundingRoundPage>(`/organizations/${orgId}/funding-rounds`, {
        method: "GET",
        query: query as Record<string, string | number | boolean | undefined>,
        signal,
      }),

    /** `GET /organizations/{orgId}/funding-rounds/summary` — header roll-up. */
    summary: (orgId: string, signal?: AbortSignal) =>
      apiRequest<FundingRoundSummary>(`/organizations/${orgId}/funding-rounds/summary`, {
        method: "GET",
        signal,
      }),

    /** `GET /organizations/{orgId}/funding-rounds/{roundId}` — one round. */
    get: (orgId: string, roundId: string, signal?: AbortSignal) =>
      apiRequest<FundingRoundRead>(
        `/organizations/${orgId}/funding-rounds/${roundId}`,
        { method: "GET", signal },
      ),

    /** `POST /organizations/{orgId}/funding-rounds` — create (member+). */
    create: (orgId: string, body: FundingRoundCreate) =>
      apiRequest<FundingRoundRead>(`/organizations/${orgId}/funding-rounds`, {
        method: "POST",
        body,
      }),

    /**
     * `PATCH /organizations/{orgId}/funding-rounds/{roundId}` — edit fields
     * (member+). `status`/`committed_amount` are not editable here.
     */
    update: (orgId: string, roundId: string, body: FundingRoundUpdate) =>
      apiRequest<FundingRoundRead>(
        `/organizations/${orgId}/funding-rounds/${roundId}`,
        { method: "PATCH", body },
      ),

    /**
     * `POST /organizations/{orgId}/funding-rounds/{roundId}/status` — the
     * only way to change status (member+). An illegal move is a 409.
     */
    changeStatus: (orgId: string, roundId: string, status: RoundStatus) =>
      apiRequest<FundingRoundRead>(
        `/organizations/${orgId}/funding-rounds/${roundId}/status`,
        { method: "POST", body: { status } },
      ),

    /** `DELETE /organizations/{orgId}/funding-rounds/{roundId}` — soft delete. */
    remove: (orgId: string, roundId: string) =>
      apiRequest<void>(`/organizations/${orgId}/funding-rounds/${roundId}`, {
        method: "DELETE",
      }),
  },

  // --- Step 9b: investor directory (startup view) -----------------------
  investorDirectory: {
    /** `GET /organizations/{orgId}/investors` — filtered investor list. */
    list: (
      orgId: string,
      query?: InvestorDirectoryListQuery,
      signal?: AbortSignal,
    ) =>
      apiRequest<InvestorDirectoryPage>(
        `/organizations/${orgId}/investors`,
        { method: "GET", query: query as Record<string, string | number | boolean | undefined>, signal },
      ),

    /** `GET /organizations/{orgId}/investors/summary` — header roll-up. */
    summary: (orgId: string, signal?: AbortSignal) =>
      apiRequest<InvestorDirectorySummary>(
        `/organizations/${orgId}/investors/summary`,
        { method: "GET", signal },
      ),

    /** `GET /organizations/{orgId}/investors/filters` — facet values. */
    filters: (orgId: string, signal?: AbortSignal) =>
      apiRequest<InvestorDirectoryFacets>(
        `/organizations/${orgId}/investors/filters`,
        { method: "GET", signal },
      ),

    /** `GET /organizations/{orgId}/investors/{investorOrgId}` — one firm. */
    get: (orgId: string, investorOrgId: string, signal?: AbortSignal) =>
      apiRequest<InvestorDirectoryDetail>(
        `/organizations/${orgId}/investors/${investorOrgId}`,
        { method: "GET", signal },
      ),
  },

  // --- Step 9c: startup discovery (investor view) ------------------------
  investorDiscovery: {
    /** `GET /investors/startups` — filtered startup list. */
    list: (
      query?: InvestorStartupListQuery,
      signal?: AbortSignal,
    ) =>
      apiRequest<InvestorStartupPage>(`/investors/startups`, {
        method: "GET",
        query: query as Record<string, string | number | boolean | undefined>,
        signal,
      }),

    /** `GET /investors/startups/filters` — facet values. */
    filters: (signal?: AbortSignal) =>
      apiRequest<InvestorStartupFilters>(`/investors/startups/filters`, {
        method: "GET",
        signal,
      }),

    /** `GET /investors/startups/{identifier}` — one startup detail. */
    get: (identifier: string, signal?: AbortSignal) =>
      apiRequest<InvestorStartupDetail>(
        `/investors/startups/${encodeURIComponent(identifier)}`,
        { method: "GET", signal },
      ),

    /** `GET /investors/startups/{identifier}/rounds` — its rounds. */
    rounds: (
      identifier: string,
      query?: { limit?: number; offset?: number },
      signal?: AbortSignal,
    ) =>
      apiRequest<InvestorRoundPage>(
        `/investors/startups/${encodeURIComponent(identifier)}/rounds`,
        { method: "GET", query, signal },
      ),
  },

  // --- Step 9d: preferences, saved searches, shortlist --------------------
  investorPreferences: {
    /** `GET /investors/me/preferences` — current thesis filters. */
    get: (signal?: AbortSignal) =>
      apiRequest<InvestorPreferenceRead>(`/investors/me/preferences`, {
        method: "GET",
        signal,
      }),

    /** `PUT /investors/me/preferences` — full replace (member+). */
    update: (body: InvestorPreferenceUpdate) =>
      apiRequest<InvestorPreferenceRead>(`/investors/me/preferences`, {
        method: "PUT",
        body,
      }),
  },

  investorSearches: {
    /** `GET /investors/me/saved-searches` — my saved searches. */
    list: (signal?: AbortSignal) =>
      apiRequest<SavedSearchRead[]>(`/investors/me/saved-searches`, {
        method: "GET",
        signal,
      }),

    /** `POST /investors/me/saved-searches` — create (member+). */
    create: (body: SavedSearchCreate) =>
      apiRequest<SavedSearchRead>(`/investors/me/saved-searches`, {
        method: "POST",
        body,
      }),

    /** `PATCH /investors/me/saved-searches/{id}` — edit (member+). */
    update: (id: string, body: SavedSearchUpdate) =>
      apiRequest<SavedSearchRead>(`/investors/me/saved-searches/${id}`, {
        method: "PATCH",
        body,
      }),

    /** `DELETE /investors/me/saved-searches/{id}` — soft delete (member+). */
    remove: (id: string) =>
      apiRequest<void>(`/investors/me/saved-searches/${id}`, {
        method: "DELETE",
      }),

    /** `GET /investors/me/saved-searches/{id}/matches` — matching startups. */
    matches: (
      id: string,
      query?: { limit?: number; offset?: number },
      signal?: AbortSignal,
    ) =>
      apiRequest<InvestorStartupPage>(
        `/investors/me/saved-searches/${id}/matches`,
        { method: "GET", query, signal },
      ),
  },

  investorShortlist: {
    /** `GET /investors/me/shortlist` — my shortlisted startups. */
    list: (signal?: AbortSignal) =>
      apiRequest<ShortlistEntryRead[]>(`/investors/me/shortlist`, {
        method: "GET",
        signal,
      }),

    /** `POST /investors/me/shortlist` — add (member+). */
    add: (body: ShortlistEntryCreate) =>
      apiRequest<ShortlistEntryRead>(`/investors/me/shortlist`, {
        method: "POST",
        body,
      }),

    /** `PATCH /investors/me/shortlist/{id}` — edit note/status (member+). */
    update: (id: string, body: ShortlistEntryUpdate) =>
      apiRequest<ShortlistEntryRead>(`/investors/me/shortlist/${id}`, {
        method: "PATCH",
        body,
      }),

    /** `DELETE /investors/me/shortlist/{id}` — remove (member+). */
    remove: (id: string) =>
      apiRequest<void>(`/investors/me/shortlist/${id}`, {
        method: "DELETE",
      }),
  },

  // --- Step 9e: investor pipeline (deals) -------------------------------
  investorDeals: {
    /** `GET /investors/deals` — my firm's deals, newest activity first. */
    list: (query?: InvestorDealListQuery, signal?: AbortSignal) =>
      apiRequest<InvestorDealPage>(`/investors/deals`, {
        method: "GET",
        query: query as Record<string, string | number | boolean | undefined>,
        signal,
      }),

    /** `GET /investors/deals/summary` — counts per stage. */
    summary: (signal?: AbortSignal) =>
      apiRequest<InvestorDealSummary>(`/investors/deals/summary`, {
        method: "GET",
        signal,
      }),

    /** `POST /investors/deals` — open a deal (member+). */
    create: (body: InvestorDealCreate) =>
      apiRequest<InvestorDealRead>(`/investors/deals`, {
        method: "POST",
        body,
      }),

    /** `GET /investors/deals/{id}` — one deal. */
    get: (dealId: string, signal?: AbortSignal) =>
      apiRequest<InvestorDealRead>(`/investors/deals/${dealId}`, {
        method: "GET",
        signal,
      }),

    /** `PATCH /investors/deals/{id}` — edit (member+). */
    update: (dealId: string, body: InvestorDealUpdate) =>
      apiRequest<InvestorDealRead>(`/investors/deals/${dealId}`, {
        method: "PATCH",
        body,
      }),

    /** `DELETE /investors/deals/{id}` — soft delete (member+). */
    remove: (dealId: string) =>
      apiRequest<void>(`/investors/deals/${dealId}`, {
        method: "DELETE",
      }),

    /** `GET /investors/deals/{id}/history` — stage-change log. */
    history: (
      dealId: string,
      query?: { limit?: number; offset?: number },
      signal?: AbortSignal,
    ) =>
      apiRequest<InvestorDealHistoryPage>(
        `/investors/deals/${dealId}/history`,
        { method: "GET", query, signal },
      ),
  },

  // --- Step 9e: startup-side view of investor deals ----------------------
  startupInvestorDeals: {
    /** `GET /organizations/{orgId}/investor-deals` — deals targeting me. */
    list: (
      orgId: string,
      query?: StartupInvestorDealListQuery,
      signal?: AbortSignal,
    ) =>
      apiRequest<StartupInvestorDealPage>(
        `/organizations/${orgId}/investor-deals`,
        {
          method: "GET",
          query: query as Record<string, string | number | boolean | undefined>,
          signal,
        },
      ),

    /** `GET /organizations/{orgId}/investor-deals/{investorOrgId}`. */
    get: (orgId: string, investorOrgId: string, signal?: AbortSignal) =>
      apiRequest<StartupInvestorDealRead>(
        `/organizations/${orgId}/investor-deals/${investorOrgId}`,
        { method: "GET", signal },
      ),

    /** `PATCH /organizations/{orgId}/investor-deals/{investorOrgId}` — stage only. */
    updateStage: (orgId: string, investorOrgId: string, stage: PipelineStage) =>
      apiRequest<StartupInvestorDealRead>(
        `/organizations/${orgId}/investor-deals/${investorOrgId}`,
        { method: "PATCH", body: { stage } },
      ),
  },

  reviews: {
    create: (sessionId: string, body: ReviewCreate) => apiRequest<ReviewRead>(`/sessions/${sessionId}/reviews`, { method: "POST", body }),
    mine: (sessionId: string, signal?: AbortSignal) => apiRequest<ReviewRead>(`/sessions/${sessionId}/reviews/me`, { method: "GET", signal }),
    remove: (id: string) => apiRequest<void>(`/session-reviews/${id}`, { method: "DELETE" }),
    forMentor: (query: { limit?: number; offset?: number } = {}, signal?: AbortSignal) => apiRequest<MentorReviewPage>("/mentor/reviews", { method: "GET", query, signal }),
    public: (handle: string, query: { limit?: number; offset?: number } = {}, signal?: AbortSignal) => apiRequest<PublicReviewPage>(`/mentors/${encodeURIComponent(handle)}/reviews`, { method: "GET", query, signal }),
  },
  /**
   * Step 8g: mentor agreements. Signing re-checks the password and answers
   * 403 REAUTH_FAILED on a wrong one (not 401, so no refresh loop).
   */
  agreements: {
    /** `POST /mentorships/{id}/agreements` — a draft (first terms or a new version). */
    create: (mentorshipId: string, body: AgreementCreate) =>
      apiRequest<AgreementRead>(`/mentorships/${mentorshipId}/agreements`, { method: "POST", body }),
    /** `GET /mentorships/{id}/agreements` — version history, newest first. */
    forMentorship: (
      mentorshipId: string,
      query: { status?: AgreementStatus; limit?: number; offset?: number } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<AgreementPage>(`/mentorships/${mentorshipId}/agreements`, { method: "GET", query, signal }),
    /** `GET /mentor/agreements` — the mentor's agreements across engagements. */
    mine: (query: MentorAgreementQuery = {}, signal?: AbortSignal) =>
      apiRequest<AgreementPage>("/mentor/agreements", { method: "GET", query, signal }),
    get: (id: string, signal?: AbortSignal) =>
      apiRequest<AgreementDetail>(`/agreements/${id}`, { method: "GET", signal }),
    update: (id: string, body: AgreementUpdate) =>
      apiRequest<AgreementRead>(`/agreements/${id}`, { method: "PATCH", body }),
    discard: (id: string) => apiRequest<void>(`/agreements/${id}`, { method: "DELETE" }),
    send: (id: string) => apiRequest<AgreementRead>(`/agreements/${id}/send`, { method: "POST" }),
    sign: (id: string, currentPassword: string) =>
      apiRequest<AgreementRead>(`/agreements/${id}/sign`, {
        method: "POST",
        body: { current_password: currentPassword },
      }),
    terminate: (id: string, reason: string) =>
      apiRequest<AgreementRead>(`/agreements/${id}/terminate`, { method: "POST", body: { reason } }),
  },
  mentorWorkspace: {
    get: (id: string, signal?: AbortSignal) => apiRequest<WorkspaceRead>(`/mentorships/${id}/workspace`, { method: "GET", signal }),
    readiness: (id: string, signal?: AbortSignal) => apiRequest<ScopedReadinessBoard>(`/mentorships/${id}/readiness`, { method: "GET", signal }),
    dashboard: (query: { limit?: number; offset?: number } = {}, signal?: AbortSignal) => apiRequest<MentorDashboardRead>("/mentor/dashboard", { method: "GET", query, signal }),
    impact: (signal?: AbortSignal) => apiRequest<ImpactRead>("/mentor/impact", { method: "GET", signal }),
    overview: (orgId: string, query: { limit?: number; offset?: number } = {}, signal?: AbortSignal) => apiRequest<StartupMentorshipOverview>(`/organizations/${orgId}/mentorships/overview`, { method: "GET", query, signal }),
  },

  /**
   * Step 8d: mentoring sessions.
   *
   * `viewer_side` decides which actions to offer and `can_join` is computed
   * server-side, so the client never guesses whether a join link is live.
   */
  sessions: {
    /** `GET /sessions` — mine, newest scheduled first. */
    list: (
      query: { upcoming?: boolean; limit?: number; offset?: number } = {},
      signal?: AbortSignal,
    ) => apiRequest<SessionPage>("/sessions", { method: "GET", query, signal }),

    /** `GET /sessions/{id}` — participant only; otherwise 404. */
    get: (sessionId: string, signal?: AbortSignal) =>
      apiRequest<SessionRead>(`/sessions/${sessionId}`, { method: "GET", signal }),

    /** `GET /mentorships/{id}/sessions` — one engagement's sessions. */
    forMentorship: (
      mentorshipId: string,
      query: { limit?: number; offset?: number } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<SessionPage>(`/mentorships/${mentorshipId}/sessions`, {
        method: "GET",
        query,
        signal,
      }),

    /**
     * `POST /mentorships/{id}/sessions` — schedule. `scheduled_at` must carry
     * a timezone offset; 409 `SLOT_TAKEN` when the instant is double-booked.
     */
    create: (mentorshipId: string, body: SessionCreate) =>
      apiRequest<SessionRead>(`/mentorships/${mentorshipId}/sessions`, {
        method: "POST",
        body,
      }),

    /** `POST …/confirm` — either side confirms a scheduled session. */
    confirm: (sessionId: string) =>
      apiRequest<SessionRead>(`/sessions/${sessionId}/confirm`, { method: "POST" }),

    /** `POST …/reschedule` — 409 when the new instant is taken. */
    reschedule: (sessionId: string, body: SessionReschedule) =>
      apiRequest<SessionRead>(`/sessions/${sessionId}/reschedule`, {
        method: "POST",
        body,
      }),

    /** `POST …/cancel` — reason is required (min 3 chars). */
    cancel: (sessionId: string, body: SessionCancel) =>
      apiRequest<SessionRead>(`/sessions/${sessionId}/cancel`, {
        method: "POST",
        body,
      }),

    /** `POST …/complete` — mentor only; writes the summary + action items. */
    complete: (sessionId: string, body: SessionComplete) =>
      apiRequest<SessionRead>(`/sessions/${sessionId}/complete`, {
        method: "POST",
        body,
      }),

    /** `POST …/no-show` — mentor only; 409 before the session starts. */
    noShow: (sessionId: string, body: SessionNoShow = {}) =>
      apiRequest<SessionRead>(`/sessions/${sessionId}/no-show`, {
        method: "POST",
        body,
      }),
  },

  // --- Step 9f: engagement (investor requests + meetings) -----------------
  /**
   * Step 9f: engagement requests and meetings.
   *
   * Requests: investor-side raise/edit/withdraw + the startup-side
   * respond (accept/decline) surfaced by `startup.*`. Meetings: the
   * investor proposes/edits and both sides transition status.
   */
  engagement: {
    /** `GET /investors/requests` — the investor's own requests. */
    listRequests: (
      query?: EngagementListQuery,
      signal?: AbortSignal,
    ) =>
      apiRequest<EngagementRequestPage>("/investors/requests", {
        method: "GET",
        query: query as Record<string, string | number | boolean | undefined>,
        signal,
      }),

    /** `POST /investors/requests` — send a request (intro/meeting/information). */
    createRequest: (body: EngagementRequestCreate) =>
      apiRequest<EngagementRequestRead>("/investors/requests", {
        method: "POST",
        body,
      }),

    /** `GET /investors/requests/{id}` — one request. */
    getRequest: (requestId: string, signal?: AbortSignal) =>
      apiRequest<EngagementRequestRead>(`/investors/requests/${requestId}`, {
        method: "GET",
        signal,
      }),

    /** `PATCH /investors/requests/{id}` — edit ask/message (open only). */
    updateRequest: (requestId: string, body: EngagementRequestUpdate) =>
      apiRequest<EngagementRequestRead>(`/investors/requests/${requestId}`, {
        method: "PATCH",
        body,
      }),

    /** `POST /investors/requests/{id}/withdraw` — withdraw an open request. */
    withdrawRequest: (requestId: string) =>
      apiRequest<EngagementRequestRead>(
        `/investors/requests/${requestId}/withdraw`,
        { method: "POST" },
      ),

    /** `GET /investors/meetings` — the investor's meetings, newest first. */
    listMeetings: (
      query?: EngagementListQuery,
      signal?: AbortSignal,
    ) =>
      apiRequest<MeetingPage>("/investors/meetings", {
        method: "GET",
        query: query as Record<string, string | number | boolean | undefined>,
        signal,
      }),

    /** `POST /investors/meetings` — propose a meeting (status `proposed`). */
    createMeeting: (body: MeetingCreate) =>
      apiRequest<MeetingRead>("/investors/meetings", {
        method: "POST",
        body,
      }),

    /** `GET /investors/meetings/{id}` — one meeting. */
    getMeeting: (meetingId: string, signal?: AbortSignal) =>
      apiRequest<MeetingRead>(`/investors/meetings/${meetingId}`, {
        method: "GET",
        signal,
      }),

    /** `PATCH /investors/meetings/{id}` — edit a proposed/confirmed meeting. */
    updateMeeting: (meetingId: string, body: MeetingUpdate) =>
      apiRequest<MeetingRead>(`/investors/meetings/${meetingId}`, {
        method: "PATCH",
        body,
      }),

    /**
     * `POST /investors/meetings/{id}/status` — confirm/cancel/complete.
     * An illegal move is a 409.
     */
    transitionMeeting: (meetingId: string, status: MeetingStatus) =>
      apiRequest<MeetingRead>(`/investors/meetings/${meetingId}/status`, {
        method: "POST",
        body: { status } satisfies MeetingStatusUpdate,
      }),

    /** `GET /organizations/{orgId}/investor-requests` — requests received. */
    listStartupRequests: (
      orgId: string,
      query?: EngagementListQuery,
      signal?: AbortSignal,
    ) =>
      apiRequest<EngagementRequestStartupPage>(
        `/organizations/${orgId}/investor-requests`,
        {
          method: "GET",
          query: query as Record<string, string | number | boolean | undefined>,
          signal,
        },
      ),

    /** `GET /organizations/{orgId}/investor-requests/{id}` — one received. */
    getStartupRequest: (orgId: string, requestId: string, signal?: AbortSignal) =>
      apiRequest<EngagementRequestStartupRead>(
        `/organizations/${orgId}/investor-requests/${requestId}`,
        { method: "GET", signal },
      ),

    /**
     * `POST /organizations/{orgId}/investor-requests/{id}/respond` —
     * the startup accepts or declines (D2).
     */
    respondStartupRequest: (
      orgId: string,
      requestId: string,
      body: EngagementRequestRespond,
    ) =>
      apiRequest<EngagementRequestStartupRead>(
        `/organizations/${orgId}/investor-requests/${requestId}/respond`,
        { method: "POST", body },
      ),

    /** `GET /organizations/{orgId}/investor-meetings` — meetings of this startup. */
    listStartupMeetings: (
      orgId: string,
      query?: EngagementListQuery,
      signal?: AbortSignal,
    ) =>
      apiRequest<MeetingPage>(`/organizations/${orgId}/investor-meetings`, {
        method: "GET",
        query: query as Record<string, string | number | boolean | undefined>,
        signal,
      }),

    /**
     * `PATCH /organizations/{orgId}/investor-meetings/{id}` — the startup
     * edits a proposed/confirmed meeting. Editing a confirmed meeting
     * re-proposes it (status returns to `proposed`).
     */
    updateStartupMeeting: (
      orgId: string,
      meetingId: string,
      body: MeetingUpdate,
    ) =>
      apiRequest<MeetingRead>(
        `/organizations/${orgId}/investor-meetings/${meetingId}`,
        { method: "PATCH", body },
      ),

    /** `POST /organizations/{orgId}/investor-meetings/{id}/status` — status transition. */
    transitionStartupMeeting: (
      orgId: string,
      meetingId: string,
      status: MeetingStatus,
    ) =>
      apiRequest<MeetingRead>(
        `/organizations/${orgId}/investor-meetings/${meetingId}/status`,
        { method: "POST", body: { status } satisfies MeetingStatusUpdate },
      ),
  },

  // --- Step 9i: offers -----------------------------------------------------
  /**
   * Step 9i: offers. `send` moves draft → sent; `counter` creates a new
   * version row (the parent is untouched, its status becomes `countered`);
   * `offerHistory` returns every version of the chain.
   */
  offers: {
    /** `GET /investors/offers` — the investor's offers, newest first. */
    list: (query?: OfferListQuery, signal?: AbortSignal) =>
      apiRequest<InvestorOfferPage>("/investors/offers", {
        method: "GET",
        query: query as Record<string, string | number | boolean | undefined>,
        signal,
      }),

    /** `POST /investors/offers` — create version v1 (status `draft`). */
    create: (body: InvestorOfferCreate) =>
      apiRequest<InvestorOfferRead>("/investors/offers", {
        method: "POST",
        body,
      }),

    /** `GET /investors/offers/{id}` — one offer version. */
    get: (offerId: string, signal?: AbortSignal) =>
      apiRequest<InvestorOfferRead>(`/investors/offers/${offerId}`, {
        method: "GET",
        signal,
      }),

    /** `PATCH /investors/offers/{id}` — edit fields (status/version immutable). */
    update: (offerId: string, body: InvestorOfferUpdate) =>
      apiRequest<InvestorOfferRead>(`/investors/offers/${offerId}`, {
        method: "PATCH",
        body,
      }),

    /** `POST /investors/offers/{id}/send` — draft → sent. */
    send: (offerId: string) =>
      apiRequest<InvestorOfferRead>(`/investors/offers/${offerId}/send`, {
        method: "POST",
      }),

    /** `POST /investors/offers/{id}/counter` — a new version row. */
    counter: (offerId: string, body: InvestorOfferCounter) =>
      apiRequest<InvestorOfferRead>(`/investors/offers/${offerId}/counter`, {
        method: "POST",
        body,
      }),

    /** `POST /investors/offers/{id}/withdraw` — withdraw an open offer. */
    withdraw: (offerId: string) =>
      apiRequest<InvestorOfferRead>(`/investors/offers/${offerId}/withdraw`, {
        method: "POST",
      }),

    /** `GET /investors/offers/{id}/history` — the full version chain. */
    history: (offerId: string, signal?: AbortSignal) =>
      apiRequest<OfferHistoryPage>(`/investors/offers/${offerId}/history`, {
        method: "GET",
        signal,
      }),

    /** `GET /organizations/{orgId}/investor-offers` — offers received by startup. */
    listForStartup: (
      orgId: string,
      query?: StartupOfferListQuery,
      signal?: AbortSignal,
    ) =>
      apiRequest<StartupOfferPage>(`/organizations/${orgId}/investor-offers`, {
        method: "GET",
        query: query as Record<string, string | number | boolean | undefined>,
        signal,
      }),

    /** `GET /organizations/{orgId}/investor-offers/{id}` — one offer. */
    getForStartup: (orgId: string, offerId: string, signal?: AbortSignal) =>
      apiRequest<StartupOfferRead>(
        `/organizations/${orgId}/investor-offers/${offerId}`,
        { method: "GET", signal },
      ),

    /** `POST /organizations/{orgId}/investor-offers/{id}/accept` — accept offer. */
    accept: (orgId: string, offerId: string) =>
      apiRequest<StartupOfferRead>(
        `/organizations/${orgId}/investor-offers/${offerId}/accept`,
        { method: "POST" },
      ),

    /** `POST /organizations/{orgId}/investor-offers/{id}/decline` — decline offer. */
    decline: (orgId: string, offerId: string) =>
      apiRequest<StartupOfferRead>(
        `/organizations/${orgId}/investor-offers/${offerId}/decline`,
        { method: "POST" },
      ),
  },

  // --- Step 9j: commitments + portfolio ------------------------------------
  /**
   * Step 9j: commitments and portfolio holdings. Status transitions go
   * through the dedicated endpoints (`status` is not PATCHable); exit
   * transitions on holdings may carry the exit date/value.
   */
  commitments: {
    /** `GET /investors/commitments` — the investor's commitments. */
    list: (query?: CommitmentListQuery, signal?: AbortSignal) =>
      apiRequest<CommitmentPage>("/investors/commitments", {
        method: "GET",
        query: query as Record<string, string | number | boolean | undefined>,
        signal,
      }),

    /** `POST /investors/commitments` — record a commitment. */
    create: (body: CommitmentCreate) =>
      apiRequest<CommitmentRead>("/investors/commitments", {
        method: "POST",
        body,
      }),

    /** `GET /investors/commitments/{id}` — one commitment. */
    get: (commitmentId: string, signal?: AbortSignal) =>
      apiRequest<CommitmentRead>(`/investors/commitments/${commitmentId}`, {
        method: "GET",
        signal,
      }),

    /** `PATCH /investors/commitments/{id}` — edit reference/committed_on. */
    update: (commitmentId: string, body: CommitmentUpdate) =>
      apiRequest<CommitmentRead>(`/investors/commitments/${commitmentId}`, {
        method: "PATCH",
        body,
      }),

    /**
     * `POST /investors/commitments/{id}/status` — pledge/document/fund/
     * cancel transition. An illegal move is a 409.
     */
    changeStatus: (commitmentId: string, status: CommitmentStatus) =>
      apiRequest<CommitmentRead>(
        `/investors/commitments/${commitmentId}/status`,
        { method: "POST", body: { status } satisfies CommitmentStatusUpdate },
      ),

    /** `GET /investors/portfolio` — the investor's holdings. */
    listHoldings: (query?: CommitmentListQuery, signal?: AbortSignal) =>
      apiRequest<HoldingPage>("/investors/portfolio", {
        method: "GET",
        query: query as Record<string, string | number | boolean | undefined>,
        signal,
      }),

    /** `POST /investors/portfolio` — add a holding. */
    createHolding: (body: HoldingCreate) =>
      apiRequest<HoldingRead>("/investors/portfolio", {
        method: "POST",
        body,
      }),

    /** `GET /investors/portfolio/{holdingId}` — one holding. */
    getHolding: (holdingId: string, signal?: AbortSignal) =>
      apiRequest<HoldingRead>(`/investors/portfolio/${holdingId}`, {
        method: "GET",
        signal,
      }),

    /** `PATCH /investors/portfolio/{holdingId}` — edit holding fields. */
    updateHolding: (holdingId: string, body: HoldingUpdate) =>
      apiRequest<HoldingRead>(`/investors/portfolio/${holdingId}`, {
        method: "PATCH",
        body,
      }),

    /**
     * `POST /investors/portfolio/{holdingId}/status` — status transition.
     * Exit transitions may carry `exited_on`/`exit_value`.
     */
    changeHoldingStatus: (holdingId: string, body: HoldingStatusUpdate) =>
      apiRequest<HoldingRead>(`/investors/portfolio/${holdingId}/status`, {
        method: "POST",
        body,
      }),
  },

  // --- Step 9k: diligence --------------------------------------------------
  /**
   * Step 9k: diligence checklists. `createChecklist` is idempotent per
   * startup (a second POST for the same startup returns the existing one);
   * items are investor-only and soft-deleted.
   */
  diligence: {
    /** `GET /investors/diligence` — the investor's checklists. */
    listChecklists: (query?: { limit?: number; offset?: number }, signal?: AbortSignal) =>
      apiRequest<DiligenceChecklistPage>("/investors/diligence", {
        method: "GET",
        query,
        signal,
      }),

    /**
     * `POST /investors/diligence` — create (idempotent per startup:
     * re-POSTing for the same startup returns the existing checklist).
     */
    createChecklist: (body: DiligenceChecklistCreate) =>
      apiRequest<DiligenceChecklistRead>("/investors/diligence", {
        method: "POST",
        body,
      }),

    /** `GET /investors/diligence/{checklistId}` — one checklist. */
    getChecklist: (checklistId: string, signal?: AbortSignal) =>
      apiRequest<DiligenceChecklistRead>(
        `/investors/diligence/${checklistId}`,
        { method: "GET", signal },
      ),

    /** `PATCH /investors/diligence/{checklistId}` — overall status/notes/scorecard. */
    updateChecklist: (checklistId: string, body: DiligenceChecklistUpdate) =>
      apiRequest<DiligenceChecklistRead>(
        `/investors/diligence/${checklistId}`,
        { method: "PATCH", body },
      ),

    /** `GET /investors/diligence/{checklistId}/items` — the item list. */
    listItems: (
      checklistId: string,
      query?: { limit?: number; offset?: number },
      signal?: AbortSignal,
    ) =>
      apiRequest<DiligenceItemPage>(
        `/investors/diligence/${checklistId}/items`,
        { method: "GET", query, signal },
      ),

    /** `POST /investors/diligence/{checklistId}/items` — add an item. */
    createItem: (checklistId: string, body: DiligenceItemCreate) =>
      apiRequest<DiligenceItemRead>(
        `/investors/diligence/${checklistId}/items`,
        { method: "POST", body },
      ),

    /** `PATCH …/items/{itemId}` — edit an item's fields. */
    updateItem: (checklistId: string, itemId: string, body: DiligenceItemUpdate) =>
      apiRequest<DiligenceItemRead>(
        `/investors/diligence/${checklistId}/items/${itemId}`,
        { method: "PATCH", body },
      ),

    /** `DELETE …/items/{itemId}` — soft-delete an item. */
    deleteItem: (checklistId: string, itemId: string) =>
      apiRequest<void>(
        `/investors/diligence/${checklistId}/items/${itemId}`,
        { method: "DELETE" },
      ),
  },

  // --- Step 9l: investor workspace -----------------------------------------
  /**
   * Step 9l: the investor workspace read surfaces — dashboard summary,
   * insights, activity feed and its stats. All are paramless reads.
   */
  workspace: {
    /** `GET /investors/dashboard/summary` — top strip + sidebar cards. */
    dashboardSummary: (signal?: AbortSignal) =>
      apiRequest<InvestorDashboardSummary>("/investors/dashboard/summary", {
        method: "GET",
        signal,
      }),

    /** `GET /investors/insights` — descriptive stats (no forecasts). */
    insights: (signal?: AbortSignal) =>
      apiRequest<InsightsResponse>("/investors/insights", {
        method: "GET",
        signal,
      }),

    /** `GET /investors/activity` — paginated activity feed. */
    activity: (
      query?: { event_type?: string; limit?: number; offset?: number },
      signal?: AbortSignal,
    ) =>
      apiRequest<ActivityPage>("/investors/activity", {
        method: "GET",
        query,
        signal,
      }),

    /** `GET /investors/activity/stats` — totals/7-day/by-type/by-day. */
    activityStats: (signal?: AbortSignal) =>
      apiRequest<ActivityStats>("/investors/activity/stats", {
        method: "GET",
        signal,
      }),
  },

  // --- Step 9m: startup investor hub ----------------------------------------
  /**
   * Step 9m: the startup's investor hub — read-only aggregates over the
   * startup's own rounds, deals, requests, meetings and audit activity.
   * Any active org member may read (viewers included); there is no write
   * surface here (visibility settings reuse the 5a profile PATCH).
   */
  investorHub: {
    /** `GET /organizations/{org_id}/investor-hub/summary` — the hub page. */
    summary: (orgId: string, signal?: AbortSignal) =>
      apiRequest<InvestorHubSummary>(`/organizations/${orgId}/investor-hub/summary`, {
        method: "GET",
        signal,
      }),

    /** `GET /organizations/{org_id}/investor-hub/rounds` — paginated rounds. */
    rounds: (
      orgId: string,
      query?: { limit?: number; offset?: number },
      signal?: AbortSignal,
    ) =>
      apiRequest<RoundProgressPage>(`/organizations/${orgId}/investor-hub/rounds`, {
        method: "GET",
        query,
        signal,
      }),

    /** `GET /organizations/{org_id}/investor-hub/activity` — paginated feed. */
    activity: (
      orgId: string,
      query?: { event_type?: string; limit?: number; offset?: number },
      signal?: AbortSignal,
    ) =>
      apiRequest<ActivityPage>(`/organizations/${orgId}/investor-hub/activity`, {
        method: "GET",
        query,
        signal,
      }),

    /** `GET /organizations/{org_id}/investor-hub/activity/stats` — aggregates. */
    activityStats: (orgId: string, signal?: AbortSignal) =>
      apiRequest<ActivityStats>(`/organizations/${orgId}/investor-hub/activity/stats`, {
        method: "GET",
        signal,
      }),
  },

  // --- Steps 7n & 7o: resume builder, ATS check, and AI tailoring -----------
  resumes: {
    list: (
      query: {
        q?: string;
        sort?: "updated_at" | "created_at";
        order?: "asc" | "desc";
        limit?: number;
        offset?: number;
      } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<components["schemas"]["ResumePage"]>("/resumes", {
        method: "GET",
        query,
        signal,
      }),

    summary: (signal?: AbortSignal) =>
      apiRequest<components["schemas"]["ResumeSummaryRead"]>("/resumes/summary", {
        method: "GET",
        signal,
      }),

    get: (resumeId: string, signal?: AbortSignal) =>
      apiRequest<components["schemas"]["ResumeRead"]>(`/resumes/${resumeId}`, {
        method: "GET",
        signal,
      }),

    create: (body: components["schemas"]["ResumeCreate"]) =>
      apiRequest<components["schemas"]["ResumeRead"]>("/resumes", {
        method: "POST",
        body,
      }),

    update: (resumeId: string, body: components["schemas"]["ResumeUpdate"]) =>
      apiRequest<components["schemas"]["ResumeRead"]>(`/resumes/${resumeId}`, {
        method: "PATCH",
        body,
      }),

    remove: (resumeId: string) =>
      apiRequest<void>(`/resumes/${resumeId}`, {
        method: "DELETE",
      }),

    duplicate: (resumeId: string) =>
      apiRequest<components["schemas"]["ResumeRead"]>(`/resumes/${resumeId}/duplicate`, {
        method: "POST",
        body: {},
      }),

    replaceExperiences: (
      resumeId: string,
      body: components["schemas"]["ResumeExperiencesReplace"],
    ) =>
      apiRequest<components["schemas"]["ResumeRead"]>(`/resumes/${resumeId}/experiences`, {
        method: "PUT",
        body,
      }),

    replaceEducation: (
      resumeId: string,
      body: components["schemas"]["ResumeEducationReplace"],
    ) =>
      apiRequest<components["schemas"]["ResumeRead"]>(`/resumes/${resumeId}/education`, {
        method: "PUT",
        body,
      }),

    replaceSkills: (
      resumeId: string,
      body: components["schemas"]["ResumeSkillsReplace"],
    ) =>
      apiRequest<components["schemas"]["ResumeRead"]>(`/resumes/${resumeId}/skills`, {
        method: "PUT",
        body,
      }),

    setDefault: (resumeId: string) =>
      apiRequest<components["schemas"]["ResumeRead"]>(`/resumes/${resumeId}/set-default`, {
        method: "POST",
        body: {},
      }),

    exportJson: (resumeId: string, signal?: AbortSignal) =>
      apiRequest<components["schemas"]["ResumeExportRead"]>(`/resumes/${resumeId}/export`, {
        method: "GET",
        signal,
      }),

    createAtsRun: (resumeId: string, body: components["schemas"]["AtsRunCreate"]) =>
      apiRequest<components["schemas"]["AtsRunRead"]>(`/resumes/${resumeId}/ats-runs`, {
        method: "POST",
        body,
      }),

    listAtsRuns: (
      resumeId: string,
      query: { limit?: number; offset?: number } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<components["schemas"]["AtsRunPage"]>(`/resumes/${resumeId}/ats-runs`, {
        method: "GET",
        query,
        signal,
      }),

    getAtsRun: (resumeId: string, runId: string, signal?: AbortSignal) =>
      apiRequest<components["schemas"]["AtsRunRead"]>(
        `/resumes/${resumeId}/ats-runs/${runId}`,
        {
          method: "GET",
          signal,
        },
      ),

    tailor: (resumeId: string, body: components["schemas"]["TailorRequest"]) =>
      apiRequest<components["schemas"]["AtsRunRead"]>(`/resumes/${resumeId}/tailor`, {
        method: "POST",
        body,
      }),
  },

  // --- Steps 7p & 7q: practice interviews and rubric scoring ---------------
  practice: {
    listDrills: (
      query: {
        category?: string;
        difficulty?: "easy" | "medium" | "hard";
        q?: string;
        limit?: number;
        offset?: number;
      } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<components["schemas"]["PracticeDrillPage"]>("/practice/drills", {
        method: "GET",
        query,
        signal,
      }),

    getDrill: (drillId: string, signal?: AbortSignal) =>
      apiRequest<components["schemas"]["PracticeDrillRead"]>(`/practice/drills/${drillId}`, {
        method: "GET",
        signal,
      }),

    rubric: (signal?: AbortSignal) =>
      apiRequest<components["schemas"]["PracticeRubricRead"]>("/practice/rubric", {
        method: "GET",
        signal,
      }),

    createSession: (body: components["schemas"]["PracticeSessionCreate"]) =>
      apiRequest<components["schemas"]["PracticeSessionRead"]>("/practice/sessions", {
        method: "POST",
        body,
      }),

    listSessions: (
      query: {
        status?: "scheduled" | "in_progress" | "completed" | "abandoned";
        sort?: "created_at" | "score";
        order?: "asc" | "desc";
        limit?: number;
        offset?: number;
      } = {},
      signal?: AbortSignal,
    ) =>
      apiRequest<components["schemas"]["PracticeSessionPage"]>("/practice/sessions", {
        method: "GET",
        query,
        signal,
      }),

    summary: (signal?: AbortSignal) =>
      apiRequest<components["schemas"]["PracticeSummaryRead"]>("/practice/sessions/summary", {
        method: "GET",
        signal,
      }),

    getSession: (sessionId: string, signal?: AbortSignal) =>
      apiRequest<components["schemas"]["PracticeSessionRead"]>(`/practice/sessions/${sessionId}`, {
        method: "GET",
        signal,
      }),

    startSession: (sessionId: string) =>
      apiRequest<components["schemas"]["PracticeSessionRead"]>(
        `/practice/sessions/${sessionId}/start`,
        {
          method: "POST",
          body: {},
        },
      ),

    submitTurn: (sessionId: string, body: components["schemas"]["PracticeTurnCreate"]) =>
      apiRequest<components["schemas"]["PracticeTurnResponse"]>(
        `/practice/sessions/${sessionId}/turns`,
        {
          method: "POST",
          body,
        },
      ),

    deleteSession: (sessionId: string) =>
      apiRequest<void>(`/practice/sessions/${sessionId}`, {
        method: "DELETE",
      }),

    scoreSession: (
      sessionId: string,
      body: components["schemas"]["PracticeScoreRequest"] = {},
    ) =>
      apiRequest<components["schemas"]["PracticeReportRead"]>(
        `/practice/sessions/${sessionId}/score`,
        {
          method: "POST",
          body,
        },
      ),

    getReport: (sessionId: string, signal?: AbortSignal) =>
      apiRequest<components["schemas"]["PracticeReportRead"]>(
        `/practice/sessions/${sessionId}/report`,
        {
          method: "GET",
          signal,
        },
      ),

    tts: (body: components["schemas"]["PracticeTtsRequest"], signal?: AbortSignal) =>
      apiRequest<Blob>("/practice/tts", {
        method: "POST",
        body,
        responseType: "blob",
        signal,
      }),
  },

  /**
   * Step 10a-10d community: spaces + membership, posts, comments and
   * reactions/bookmarks/views. Feed listing arrives with 10e.
   */
  community: {
    /** All spaces the caller may see (lounges only for matching roles). */
    listSpaces: (signal?: AbortSignal) =>
      apiRequest<CommunitySpaceListOut>("/community/spaces", { method: "GET", signal }),

    getSpace: (slug: string, signal?: AbortSignal) =>
      apiRequest<CommunitySpaceRead>(`/community/spaces/${slug}`, { method: "GET", signal }),

    /** Join (follow) a space; idempotent, returns the updated space. */
    joinSpace: (slug: string) =>
      apiRequest<CommunitySpaceRead>(`/community/spaces/${slug}/join`, {
        method: "POST",
        body: {},
      }),

    /** Leave a space; returns the updated space. */
    leaveSpace: (slug: string) =>
      apiRequest<CommunitySpaceRead>(`/community/spaces/${slug}/membership`, {
        method: "DELETE",
      }),

    listModerators: (slug: string, signal?: AbortSignal) =>
      apiRequest<CommunityModeratorsOut>(`/community/spaces/${slug}/moderators`, {
        method: "GET",
        signal,
      }),

    /** Create a post (verified email; rate-limited; 409 DUPLICATE_POST). */
    createPost: (body: CommunityPostCreate) =>
      apiRequest<CommunityPostRead>("/community/posts", { method: "POST", body }),

    getPost: (postId: string, signal?: AbortSignal) =>
      apiRequest<CommunityPostRead>(`/community/posts/${postId}`, { method: "GET", signal }),

    /** Author-only edit inside the 30-minute window (403 EDIT_WINDOW_EXPIRED). */
    updatePost: (postId: string, body: CommunityPostUpdate) =>
      apiRequest<CommunityPostRead>(`/community/posts/${postId}`, { method: "PATCH", body }),

    /** Author-only soft delete (no time limit). */
    deletePost: (postId: string) =>
      apiRequest<void>(`/community/posts/${postId}`, { method: "DELETE" }),

    /** Author-only: publish a draft post. */
    publishPost: (postId: string) =>
      apiRequest<CommunityPostRead>(`/community/posts/${postId}/publish`, { method: "POST" }),

    /** Join a discussion topic post (idempotent). */
    joinDiscussion: (postId: string) =>
      apiRequest<CommunityPostRead>(`/community/posts/${postId}/join`, { method: "PUT", body: {} }),

    /** Leave a discussion topic post (idempotent). */
    leaveDiscussion: (postId: string) =>
      apiRequest<CommunityPostRead>(`/community/posts/${postId}/join`, { method: "DELETE" }),

    /** List joined participants of a discussion post. */
    listParticipants: (
      postId: string,
      query?: { limit?: number; cursor?: string },
      signal?: AbortSignal,
    ) =>
      apiRequest<CommunityParticipantPage>(`/community/posts/${postId}/participants`, {
        method: "GET",
        query,
        signal,
      }),

    /** Flat ascending comment list; build the tree from parent_id. */
    listComments: (
      postId: string,
      query?: { limit?: number; cursor?: string },
      signal?: AbortSignal,
    ) =>
      apiRequest<CommunityCommentPage>(`/community/posts/${postId}/comments`, {
        method: "GET",
        query,
        signal,
      }),

    createComment: (postId: string, body: CommunityCommentCreate) =>
      apiRequest<CommunityCommentRead>(`/community/posts/${postId}/comments`, {
        method: "POST",
        body,
      }),

    updateComment: (commentId: string, body: CommunityCommentUpdate) =>
      apiRequest<CommunityCommentRead>(`/community/comments/${commentId}`, {
        method: "PATCH",
        body,
      }),

    deleteComment: (commentId: string) =>
      apiRequest<void>(`/community/comments/${commentId}`, { method: "DELETE" }),

    /** Post author or space moderator marks the accepted answer (questions only). */
    acceptAnswer: (postId: string, commentId: string) =>
      apiRequest<CommunityPostRead>(`/community/posts/${postId}/accepted-answer`, {
        method: "PUT",
        body: { comment_id: commentId },
      }),

    clearAcceptedAnswer: (postId: string) =>
      apiRequest<CommunityPostRead>(`/community/posts/${postId}/accepted-answer`, {
        method: "DELETE",
      }),

    /** Idempotent reaction toggle pair ("helpful" moves the counter once). */
    addPostReaction: (postId: string, kind: CommunityVoteKind) =>
      apiRequest<void>(`/community/posts/${postId}/reactions/${kind}`, { method: "PUT" }),

    removePostReaction: (postId: string, kind: CommunityVoteKind) =>
      apiRequest<void>(`/community/posts/${postId}/reactions/${kind}`, { method: "DELETE" }),

    addCommentReaction: (commentId: string, kind: CommunityVoteKind) =>
      apiRequest<void>(`/community/comments/${commentId}/reactions/${kind}`, { method: "PUT" }),

    removeCommentReaction: (commentId: string, kind: CommunityVoteKind) =>
      apiRequest<void>(`/community/comments/${commentId}/reactions/${kind}`, {
        method: "DELETE",
      }),

    addBookmark: (postId: string) =>
      apiRequest<void>(`/community/posts/${postId}/bookmark`, { method: "PUT" }),

    removeBookmark: (postId: string) =>
      apiRequest<void>(`/community/posts/${postId}/bookmark`, { method: "DELETE" }),

    listBookmarks: (query?: { limit?: number; cursor?: string }, signal?: AbortSignal) =>
      apiRequest<CommunityBookmarkPage>("/community/bookmarks", {
        method: "GET",
        query,
        signal,
      }),

    /** Deduplicated view ping (fire-and-forget on the post page). */
    recordView: (postId: string) =>
      apiRequest<void>(`/community/posts/${postId}/view`, { method: "POST" }),

    // ------------------------------------------------- Step 10e feed

    /**
     * The community feed. Tabs: for-you | following | unanswered | top.
     * `space` narrows to one visible space and fills `pinned` on the
     * first page; `tag` filters case-insensitively.
     */
    getFeed: (
      query?: {
        tab?: CommunityFeedTab | "joined";
        space?: string;
        tag?: string;
        q?: string;
        cursor?: string;
        limit?: number;
      },
      signal?: AbortSignal,
    ) => apiRequest<CommunityFeedPage>("/community/feed", { method: "GET", query, signal }),

    listNotifications: (
      query?: { limit?: number; cursor?: string },
      signal?: AbortSignal,
    ) =>
      apiRequest<CommunityNotificationPage>("/community/notifications", {
        method: "GET",
        query,
        signal,
      }),

    markNotificationRead: (notificationId: string) =>
      apiRequest<CommunityNotificationRead>(`/community/notifications/${notificationId}/read`, {
        method: "POST",
        body: {},
      }),

    markAllNotificationsRead: () =>
      apiRequest<{ updated: number }>("/community/notifications/read-all", {
        method: "POST",
        body: {},
      }),

    /** Trending tags of the last 7 days. */
    getTrendingTags: (query?: { limit?: number }, signal?: AbortSignal) =>
      apiRequest<CommunityTrendingTagsOut>("/community/tags/trending", {
        method: "GET",
        query,
        signal,
      }),

    /** The caller's contribution counters (sidebar persona card). */
    getMyStats: (signal?: AbortSignal) =>
      apiRequest<CommunityMyStats>("/community/me/stats", { method: "GET", signal }),

    // ------------------------------------------------ Step 10f polls

    /** Poll of a post; counts are null until results are visible to the caller. */
    getPoll: (postId: string, signal?: AbortSignal) =>
      apiRequest<CommunityPollRead>(`/community/posts/${postId}/poll`, {
        method: "GET",
        signal,
      }),

    /** One vote per user, final (409 ALREADY_VOTED / POLL_CLOSED). */
    votePoll: (postId: string, optionId: string) =>
      apiRequest<CommunityPollRead>(`/community/posts/${postId}/poll/vote`, {
        method: "PUT",
        body: { option_id: optionId },
      }),

    // ------------------------------------------- Step 10g compose scan

    /** Stateless compose-preview scan (nothing stored server-side). */
    composeScan: (body: CommunityScanRequest, signal?: AbortSignal) =>
      apiRequest<CommunityScanResult>("/community/compose/scan", {
        method: "POST",
        body,
        signal,
      }),

    // ------------------------------------------- Step 10h moderation

    /** Space moderator/host hides a post (author still sees it). */
    hidePost: (postId: string) =>
      apiRequest<CommunityPostRead>(`/community/posts/${postId}/hide`, {
        method: "POST",
        body: {},
      }),

    /** Space moderator/host removes a post; the reason reaches the author. */
    removePostAsModerator: (postId: string, reason: string) =>
      apiRequest<CommunityPostRead>(`/community/posts/${postId}/remove`, {
        method: "POST",
        body: { reason },
      }),

    restorePost: (postId: string) =>
      apiRequest<CommunityPostRead>(`/community/posts/${postId}/restore`, {
        method: "POST",
        body: {},
      }),

    hideComment: (commentId: string) =>
      apiRequest<CommunityCommentRead>(`/community/comments/${commentId}/hide`, {
        method: "POST",
        body: {},
      }),

    removeCommentAsModerator: (commentId: string, reason: string) =>
      apiRequest<CommunityCommentRead>(`/community/comments/${commentId}/remove`, {
        method: "POST",
        body: { reason },
      }),

    restoreComment: (commentId: string) =>
      apiRequest<CommunityCommentRead>(`/community/comments/${commentId}/restore`, {
        method: "POST",
        body: {},
      }),

    /** Open reports about posts/comments in the spaces the caller moderates. */
    listReportedForModerator: (
      query?: { cursor?: string; limit?: number },
      signal?: AbortSignal,
    ) =>
      apiRequest<CommunityReportedPage>("/community/moderation/reported", {
        method: "GET",
        query,
        signal,
      }),
  },

  /**
   * Step 10g user reports: report a community post/comment to Trust &
   * Safety, and the caller's own report receipts.
   */
  userReports: {
    create: (body: UserReportCreate) =>
      apiRequest<UserReportReceipt>("/reports", { method: "POST", body }),

    mine: (query?: { cursor?: string; limit?: number }, signal?: AbortSignal) =>
      apiRequest<UserReportPage>("/reports/mine", { method: "GET", query, signal }),
  },

  /**
   * Step 10i AMAs: upcoming list with the caller's RSVP state; RSVP and
   * un-RSVP are idempotent. Scheduling/cancel stay API-only for now (no
   * host UI in this design).
   */
  amas: {
    listUpcoming: (query?: { cursor?: string; limit?: number }, signal?: AbortSignal) =>
      apiRequest<CommunityAmaPage>("/community/amas", { method: "GET", query, signal }),

    rsvp: (amaId: string) =>
      apiRequest<CommunityAmaRead>(`/community/amas/${amaId}/rsvp`, {
        method: "PUT",
        body: {},
      }),

    cancelRsvp: (amaId: string) =>
      apiRequest<CommunityAmaRead>(`/community/amas/${amaId}/rsvp`, { method: "DELETE" }),
  },

  /**
   * Step 10j/10k events: upcoming list with filters, detail (meeting link
   * only for the host and registered callers), register/cancel with
   * waitlist, and the caller's registrations. Host create/edit/publish/
   * cancel and attendance marking stay API-only for now.
   */
  events: {
    list: (query: EventListQuery = {}, signal?: AbortSignal) =>
      apiRequest<EventPage>("/events", {
        method: "GET",
        query: query as Record<string, string | number | boolean | undefined>,
        signal,
      }),

    get: (eventId: string, signal?: AbortSignal) =>
      apiRequest<EventRead>(`/events/${eventId}`, { method: "GET", signal }),

    /** Register (or join the waitlist when full); idempotent. 409 NOT_BOOKABLE / INVITE_ONLY. */
    register: (eventId: string) =>
      apiRequest<EventRead>(`/events/${eventId}/registration`, { method: "PUT", body: {} }),

    /** Cancel my seat/waitlist spot; a freed seat promotes the waitlist. */
    cancelRegistration: (eventId: string) =>
      apiRequest<EventRead>(`/events/${eventId}/registration`, { method: "DELETE" }),

    myRegistrations: (query?: { cursor?: string; limit?: number }, signal?: AbortSignal) =>
      apiRequest<EventMyRegistrationPage>("/events/registrations/mine", {
        method: "GET",
        query,
        signal,
      }),
  },

  /**
   * Community user profiles: the public card with follow state, a
   * member's post list (owners also see their anonymous and hidden
   * posts for management), followers/following lists, follow/unfollow
   * and removing one of your own followers. All idempotent writes.
   */
  communityProfiles: {
    get: (userId: string, signal?: AbortSignal) =>
      apiRequest<CommunityProfileRead>(`/community/users/${userId}`, {
        method: "GET",
        signal,
      }),

    posts: (
      userId: string,
      query?: { cursor?: string; limit?: number; status?: "published" | "draft" },
      signal?: AbortSignal,
    ) =>
      apiRequest<CommunityProfilePostPage>(`/community/users/${userId}/posts`, {
        method: "GET",
        query,
        signal,
      }),

    followers: (
      userId: string,
      query?: { cursor?: string; limit?: number },
      signal?: AbortSignal,
    ) =>
      apiRequest<CommunityFollowPage>(`/community/users/${userId}/followers`, {
        method: "GET",
        query,
        signal,
      }),

    following: (
      userId: string,
      query?: { cursor?: string; limit?: number },
      signal?: AbortSignal,
    ) =>
      apiRequest<CommunityFollowPage>(`/community/users/${userId}/following`, {
        method: "GET",
        query,
        signal,
      }),

    /** Idempotent; 409 SELF_ACTION for yourself. Returns the refreshed card. */
    follow: (userId: string) =>
      apiRequest<CommunityProfileRead>(`/community/users/${userId}/follow`, {
        method: "PUT",
        body: {},
      }),

    unfollow: (userId: string) =>
      apiRequest<CommunityProfileRead>(`/community/users/${userId}/follow`, {
        method: "DELETE",
      }),

    /** Drop one of MY followers (idempotent, 204). */
    removeFollower: (followerId: string) =>
      apiRequest<void>(`/community/users/me/followers/${followerId}`, {
        method: "DELETE",
      }),
  },

  /**
   * Step 15a admin console: sign-in (password -> TOTP), own profile, own
   * sessions and recovery codes. Every call uses the in-memory admin token.
   */
  admin: {
    auth: {
      /** Step 1: password. Returns an MFA challenge, never a session. */
      login: (body: AdminLoginRequest) =>
        adminRequest<AdminLoginResponse>("/admin/auth/login", { body, auth: false }),

      /** Step 2: TOTP or recovery code. Starts the session (cookie + memory token). */
      verifyMfa: async (body: AdminMfaVerifyRequest) => {
        const tokens = await adminRequest<AdminTokenResponse>("/admin/auth/mfa/verify", {
          body,
          auth: false,
        });
        adminAccessToken = tokens.access_token;
        return tokens;
      },

      /** Rotate via the cookie; resets the idle timer, never the absolute cap. */
      refresh: refreshAdminSession,

      /** Revoke the session behind the cookie; local state is cleared regardless. */
      logout: async () => {
        try {
          await adminRequest<void>("/admin/auth/logout", { method: "POST", auth: false });
        } finally {
          adminAccessToken = null;
        }
      },
    },

    me: (signal?: AbortSignal) => adminRequest<AdminMeRead>("/admin/me", { signal }),

    updateMe: (body: AdminMeUpdate) =>
      adminRequest<AdminMeRead>("/admin/me", { method: "PATCH", body }),

    /** Step 15l: your own console preferences (any active admin; no reason needed). */
    preferences: (signal?: AbortSignal) =>
      adminRequest<AdminPreferencesRead>("/admin/me/preferences", { signal }),

    /** Send only what changes; a change that changes nothing writes nothing. */
    updatePreferences: (body: AdminPreferencesUpdate) =>
      adminRequest<AdminPreferencesRead>("/admin/me/preferences", { method: "PATCH", body }),

    sessions: (query: { limit?: number; offset?: number } = {}, signal?: AbortSignal) =>
      adminRequest<AdminSessionPage>("/admin/me/sessions", { query, signal }),

    revokeSession: (sessionId: string) =>
      adminRequest<void>(`/admin/me/sessions/${sessionId}`, { method: "DELETE" }),

    regenerateRecoveryCodes: (body: RecoveryCodesRegenerateRequest) =>
      adminRequest<RecoveryCodesResponse>("/admin/me/mfa/recovery-codes", {
        method: "POST",
        body,
      }),

    /**
     * Super admin only: the IP allow-list and session timeout are not
     * self-editable through /admin/me, so the edit page saves them here
     * against the admin's own id (the server keeps the current IP allowed).
     */
    /**
     * Manager+: active admin staff (Step 15a endpoint; first used by the 15p
     * template owner picker). `level` filters one permission level.
     */
    listStaff: (
      query: { level?: AdminPermissionLevel; q?: string; limit?: number; offset?: number } = {},
      signal?: AbortSignal,
    ) => adminRequest<AdminStaffPage>("/admin/staff", { query: { ...query }, signal }),

    updateStaff: (userId: string, body: AdminStaffUpdate) =>
      adminRequest<AdminStaffRead>(`/admin/staff/${userId}`, { method: "PATCH", body }),

    /** Step 15b: your own actions in the audit log (any admin level). */
    myAuditEvents: (
      query: Pick<AuditEventQuery, "from" | "to" | "category" | "outcome" | "limit" | "offset"> = {},
      signal?: AbortSignal,
    ) => adminRequest<AuditEventPage>("/admin/me/audit-events", { query: { ...query }, signal }),

    /**
     * Step 15b audit log. Reads need manager level or above; approve/deny
     * need a super admin who is not the requester (409 SELF_ACTION); only
     * the requester may download (404 for anyone else).
     */
    audit: {
      events: (query: AuditEventQuery = {}, signal?: AbortSignal) =>
        adminRequest<AuditEventPage>("/admin/audit/events", { query: { ...query }, signal }),

      event: (eventId: number, signal?: AbortSignal) =>
        adminRequest<AuditEventDetail>(`/admin/audit/events/${eventId}`, { signal }),

      summary: (signal?: AbortSignal) =>
        adminRequest<AuditSummary>("/admin/audit/summary", { signal }),

      integrityChecks: (query: { limit?: number; offset?: number } = {}, signal?: AbortSignal) =>
        adminRequest<AuditIntegrityCheckPage>("/admin/audit/integrity-checks", { query, signal }),

      /** ``full`` needs a super admin; ``incremental`` continues from the last ok check. */
      runIntegrityCheck: (mode: "incremental" | "full" = "incremental") =>
        adminRequest<AuditIntegrityCheckRead>("/admin/audit/integrity-checks", {
          method: "POST",
          body: { mode },
        }),

      exports: (
        query: { status?: ExportStatus; mine?: boolean; limit?: number; offset?: number } = {},
        signal?: AbortSignal,
      ) => adminRequest<AuditExportPage>("/admin/audit/exports", { query, signal }),

      requestExport: (body: AuditExportCreate) =>
        adminRequest<AuditExportRead>("/admin/audit/exports", { method: "POST", body }),

      approveExport: (exportId: string, note?: string) =>
        adminRequest<AuditExportRead>(`/admin/audit/exports/${exportId}/approve`, {
          method: "POST",
          body: note ? { note } : {},
        }),

      denyExport: (exportId: string, reason: string) =>
        adminRequest<AuditExportRead>(`/admin/audit/exports/${exportId}/deny`, {
          method: "POST",
          body: { reason },
        }),

      /** Short-lived signed URL; 409 EXPORT_NOT_READY, 410 EXPORT_EXPIRED. */
      downloadExport: (exportId: string) =>
        adminRequest<AuditExportDownload>(`/admin/audit/exports/${exportId}/download`),
    },

    /**
     * Step 15c users. Reads need support level or above. Every write needs a
     * ``reason`` and is audited; acting on yourself is 409 SELF_ACTION, on an
     * active admin 409 ADMIN_ACCOUNT, a no-op or deleted account 409
     * INVALID_STATE. Verification needs manager, delete needs super admin.
     */
    users: {
      list: (query: AdminUserQuery = {}, signal?: AbortSignal) =>
        adminRequest<AdminUserPage>("/admin/users", { query: { ...query }, signal }),

      summary: (signal?: AbortSignal) =>
        adminRequest<AdminUserSummary>("/admin/users/summary", { signal }),

      get: (userId: string, signal?: AbortSignal) =>
        adminRequest<AdminUserDetail>(`/admin/users/${userId}`, { signal }),

      suspend: (userId: string, reason: string) =>
        adminRequest<AdminUserDetail>(`/admin/users/${userId}/suspend`, {
          method: "POST",
          body: { reason },
        }),

      restore: (userId: string, reason: string) =>
        adminRequest<AdminUserDetail>(`/admin/users/${userId}/restore`, {
          method: "POST",
          body: { reason },
        }),

      /** Ends every refresh session; issued access tokens live out their 15 minutes. */
      forceLogout: (userId: string, reason: string) =>
        adminRequest<AdminUserDetail>(`/admin/users/${userId}/force-logout`, {
          method: "POST",
          body: { reason },
        }),

      revokeSession: (userId: string, sessionId: string, reason: string) =>
        adminRequest<AdminUserDetail>(`/admin/users/${userId}/sessions/${sessionId}/revoke`, {
          method: "POST",
          body: { reason },
        }),

      setVerification: (userId: string, body: AdminUserVerificationUpdate) =>
        adminRequest<AdminUserDetail>(`/admin/users/${userId}/verification`, {
          method: "POST",
          body,
        }),

      /** Soft delete; ``confirm_email`` must match the account (422 otherwise). */
      remove: (userId: string, body: AdminUserDeleteRequest) =>
        adminRequest<AdminUserDetail>(`/admin/users/${userId}/delete`, { method: "POST", body }),
    },

    /**
     * Step 15d verification queue. Summary needs analyst level, reads and
     * check results support, approve/reject/revoke manager. Every write needs
     * a ``reason`` (internal, audited); ``applicant_message`` is what the
     * applicant sees. Approve is 409 CHECKS_INCOMPLETE until every check is
     * passed or skipped; reviewing yourself or your own org is 409 SELF_ACTION.
     */
    verifications: {
      list: (query: AdminVerificationQuery = {}, signal?: AbortSignal) =>
        adminRequest<AdminVerificationPage>("/admin/verifications", { query: { ...query }, signal }),

      summary: (signal?: AbortSignal) =>
        adminRequest<AdminVerificationSummary>("/admin/verifications/summary", { signal }),

      get: (id: string, signal?: AbortSignal) =>
        adminRequest<AdminVerificationDetail>(`/admin/verifications/${id}`, { signal }),

      /** Short-lived signed URL; the view is audited as sensitive access. */
      evidence: (id: string, checkId: string) =>
        adminRequest<FileDownloadRead>(`/admin/verifications/${id}/checks/${checkId}/evidence`).then(
          (result) => ({ ...result, url: browserStorageUrl(result.url) }),
        ),

      updateCheck: (id: string, checkId: string, body: VerificationCheckUpdate) =>
        adminRequest<AdminVerificationDetail>(`/admin/verifications/${id}/checks/${checkId}`, {
          method: "PATCH",
          body,
        }),

      approve: (id: string, reason: string) =>
        adminRequest<AdminVerificationDetail>(`/admin/verifications/${id}/approve`, {
          method: "POST",
          body: { reason },
        }),

      /** Also used for "request changes": the message tells the applicant what to fix. */
      reject: (id: string, body: VerificationRejection) =>
        adminRequest<AdminVerificationDetail>(`/admin/verifications/${id}/reject`, {
          method: "POST",
          body,
        }),

      revoke: (id: string, body: VerificationRejection) =>
        adminRequest<AdminVerificationDetail>(`/admin/verifications/${id}/revoke`, {
          method: "POST",
          body,
        }),
    },

    /** Step 15e: moderation queue (summary: analyst+; the rest support+, enforcement manager+). */
    moderation: {
      summary: (signal?: AbortSignal) =>
        adminRequest<AdminModerationSummary>("/admin/moderation/summary", { signal }),

      listCases: (query: AdminCaseQuery = {}, signal?: AbortSignal) =>
        adminRequest<AdminCasePage>("/admin/moderation/cases", { query: { ...query }, signal }),

      getCase: (id: string, signal?: AbortSignal) =>
        adminRequest<AdminCaseDetail>(`/admin/moderation/cases/${id}`, { signal }),

      openCase: (body: CaseCreate) =>
        adminRequest<AdminCaseDetail>("/admin/moderation/cases", { method: "POST", body }),

      updateCase: (id: string, body: CaseUpdate) =>
        adminRequest<AdminCaseDetail>(`/admin/moderation/cases/${id}`, { method: "PATCH", body }),

      /** Support+ may take or drop a case themselves; anything else needs manager+. */
      assignCase: (id: string, body: CaseAssign) =>
        adminRequest<AdminCaseDetail>(`/admin/moderation/cases/${id}/assign`, { method: "POST", body }),

      escalateCase: (id: string, reason: string) =>
        adminRequest<AdminCaseDetail>(`/admin/moderation/cases/${id}/escalate`, {
          method: "POST",
          body: { reason },
        }),

      /** dismissed / warned: support+; removed / suspended: manager+. */
      resolveCase: (id: string, body: CaseResolve) =>
        adminRequest<AdminCaseDetail>(`/admin/moderation/cases/${id}/resolve`, { method: "POST", body }),
    },

    /** Step 15e: individual user reports (support+). */
    reports: {
      list: (query: AdminReportQuery = {}, signal?: AbortSignal) =>
        adminRequest<AdminReportPage>("/admin/reports", { query: { ...query }, signal }),

      get: (id: string, signal?: AbortSignal) =>
        adminRequest<AdminReportDetail>(`/admin/reports/${id}`, { signal }),

      /** Closes this report only; the case stays open. */
      dismiss: (id: string, reason: string) =>
        adminRequest<AdminReportDetail>(`/admin/reports/${id}/dismiss`, {
          method: "POST",
          body: { reason },
        }),
    },


    /** Step 15f: appeals (support+ reads, records and self-assigns; manager+ decides and assigns others). */
    appeals: {
      list: (query: AdminAppealQuery = {}, signal?: AbortSignal) =>
        adminRequest<AdminAppealPage>("/admin/appeals", { query: { ...query }, signal }),

      get: (id: string, signal?: AbortSignal) =>
        adminRequest<AdminAppealDetail>(`/admin/appeals/${id}`, { signal }),

      /** An appeal received outside the product (e.g. by email from a suspended user). */
      record: (body: AdminAppealRecord) =>
        adminRequest<AdminAppealDetail>("/admin/appeals", { method: "POST", body }),

      assign: (id: string, body: CaseAssign) =>
        adminRequest<AdminAppealDetail>(`/admin/appeals/${id}/assign`, { method: "POST", body }),

      /** upheld / overturned (an overturn restores what the decision changed). */
      decide: (id: string, body: AppealDecide) =>
        adminRequest<AdminAppealDetail>(`/admin/appeals/${id}/decide`, { method: "POST", body }),
    },

    /** Step 15f: disputes (support+ records and works them; manager+ assigns others and resolves). */
    disputes: {
      list: (query: AdminDisputeQuery = {}, signal?: AbortSignal) =>
        adminRequest<AdminDisputePage>("/admin/disputes", { query: { ...query }, signal }),

      get: (id: string, signal?: AbortSignal) =>
        adminRequest<AdminDisputeDetail>(`/admin/disputes/${id}`, { signal }),

      create: (body: DisputeCreate) =>
        adminRequest<AdminDisputeDetail>("/admin/disputes", { method: "POST", body }),

      update: (id: string, body: DisputeUpdate) =>
        adminRequest<AdminDisputeDetail>(`/admin/disputes/${id}`, { method: "PATCH", body }),

      /** Records an outcome; no money moves (there is no escrow). */
      resolve: (id: string, body: DisputeResolve) =>
        adminRequest<AdminDisputeDetail>(`/admin/disputes/${id}/resolve`, { method: "POST", body }),
    },

    /** Step 15g: trust policies, rules and blocklists (support+ reads and evaluates; manager+ writes). */
    policies: {
      list: (query: AdminPolicyQuery = {}, signal?: AbortSignal) =>
        adminRequest<PolicyPage>("/admin/policies", { query: { ...query }, signal }),

      get: (id: string, signal?: AbortSignal) =>
        adminRequest<PolicyDetail>(`/admin/policies/${id}`, { signal }),

      create: (body: PolicyCreate) =>
        adminRequest<PolicyDetail>("/admin/policies", { method: "POST", body }),

      update: (id: string, body: PolicyUpdate) =>
        adminRequest<PolicyDetail>(`/admin/policies/${id}`, { method: "PATCH", body }),

      /** Test text against the live keyword / blocklist rules; nothing is stored (30 per minute). */
      evaluate: (body: EvaluateRequest) =>
        adminRequest<EvaluateResult>("/admin/policies/evaluate", { method: "POST", body }),

      listRules: (query: AdminRuleQuery = {}, signal?: AbortSignal) =>
        adminRequest<RulePage>("/admin/policy-rules", { query: { ...query }, signal }),

      /** Only keyword / blocklist rules can be active (422 RULE_NOT_EXECUTABLE otherwise). */
      createRule: (policyId: string, body: RuleCreate) =>
        adminRequest<RuleView>(`/admin/policies/${policyId}/rules`, { method: "POST", body }),

      updateRule: (id: string, body: RuleUpdate) =>
        adminRequest<RuleView>(`/admin/policy-rules/${id}`, { method: "PATCH", body }),

      listBlocklists: (query: AdminBlocklistQuery = {}, signal?: AbortSignal) =>
        adminRequest<BlocklistPage>("/admin/blocklists", { query: { ...query }, signal }),

      getBlocklist: (id: string, signal?: AbortSignal) =>
        adminRequest<BlocklistDetail>(`/admin/blocklists/${id}`, { signal }),

      createBlocklist: (body: BlocklistCreate) =>
        adminRequest<BlocklistDetail>("/admin/blocklists", { method: "POST", body }),

      updateBlocklist: (id: string, body: BlocklistUpdate) =>
        adminRequest<BlocklistDetail>(`/admin/blocklists/${id}`, { method: "PATCH", body }),
    },

    /** Step 15g: fraud detections (support+ reads and reviews). */
    fraud: {
      list: (query: AdminDetectionQuery = {}, signal?: AbortSignal) =>
        adminRequest<AdminDetectionPage>("/admin/fraud-detections", { query: { ...query }, signal }),

      get: (id: string, signal?: AbortSignal) =>
        adminRequest<AdminDetectionDetail>(`/admin/fraud-detections/${id}`, { signal }),

      /** confirmed opens or joins a moderation case of type fraud; false_positive closes only. */
      review: (id: string, body: DetectionReview) =>
        adminRequest<AdminDetectionDetail>(`/admin/fraud-detections/${id}/review`, {
          method: "POST",
          body,
        }),
    },

    /** Step 15g: security alerts (support+ reads; manager+ acknowledges, resolves or dismisses). */
    securityAlerts: {
      list: (query: AdminAlertQuery = {}, signal?: AbortSignal) =>
        adminRequest<AdminAlertPage>("/admin/security-alerts", { query: { ...query }, signal }),

      update: (id: string, body: AlertUpdate) =>
        adminRequest<AdminAlertItem>(`/admin/security-alerts/${id}`, { method: "PATCH", body }),
    },

    /**
     * Step 15h: support tickets (support+ works the queue, replies, notes,
     * changes status / priority / category and takes or releases; manager+
     * assigns to someone else). Field changes need a `reason`.
     */
    support: {
      categories: (signal?: AbortSignal) =>
        adminRequest<TicketCategoryList>("/admin/support/categories", { signal }),

      list: (query: AdminTicketQuery = {}, signal?: AbortSignal) =>
        adminRequest<AdminTicketPage>("/admin/support/tickets", { query: { ...query }, signal }),

      get: (id: string, signal?: AbortSignal) =>
        adminRequest<AdminTicketDetail>(`/admin/support/tickets/${id}`, { signal }),

      /** 404 when no unassigned ticket is waiting on staff. */
      claimNext: () =>
        adminRequest<AdminTicketDetail>("/admin/support/tickets/claim-next", { method: "POST" }),

      update: (id: string, body: TicketUpdate) =>
        adminRequest<AdminTicketDetail>(`/admin/support/tickets/${id}`, { method: "PATCH", body }),

      /** `internal: true` is a staff-only note; otherwise the requester sees it. */
      message: (id: string, body: StaffTicketMessage) =>
        adminRequest<AdminTicketDetail>(`/admin/support/tickets/${id}/messages`, {
          method: "POST",
          body,
        }),
    },

    /** Step 15h: help articles and internal runbooks (analyst+ reads; manager+ writes). */
    help: {
      list: (query: AdminHelpArticleQuery = {}, signal?: AbortSignal) =>
        adminRequest<AdminHelpArticlePage>("/admin/help/articles", { query: { ...query }, signal }),

      get: (id: string, signal?: AbortSignal) =>
        adminRequest<AdminHelpArticleDetail>(`/admin/help/articles/${id}`, { signal }),

      create: (body: HelpArticleCreate) =>
        adminRequest<AdminHelpArticleDetail>("/admin/help/articles", { method: "POST", body }),

      update: (id: string, body: HelpArticleUpdate) =>
        adminRequest<AdminHelpArticleDetail>(`/admin/help/articles/${id}`, { method: "PATCH", body }),
    },

    /**
     * Step 15i: data-rights and authority requests (support+ reads, records and
     * works them; manager+ assigns others, handles authority requests and closes).
     * Closing records the decision only — nothing is exported or erased.
     */
    dataRequests: {
      list: (query: AdminDataRequestQuery = {}, signal?: AbortSignal) =>
        adminRequest<AdminDataRequestPage>("/admin/data-requests", { query: { ...query }, signal }),

      get: (id: string, signal?: AbortSignal) =>
        adminRequest<AdminDataRequestDetail>(`/admin/data-requests/${id}`, { signal }),

      create: (body: DataRequestCreate) =>
        adminRequest<AdminDataRequestDetail>("/admin/data-requests", { method: "POST", body }),

      update: (id: string, body: DataRequestUpdate) =>
        adminRequest<AdminDataRequestDetail>(`/admin/data-requests/${id}`, { method: "PATCH", body }),

      close: (id: string, body: DataRequestClose) =>
        adminRequest<AdminDataRequestDetail>(`/admin/data-requests/${id}/close`, {
          method: "POST",
          body,
        }),
    },

    /** Step 15i: versioned consent notices (analyst+ reads; manager+ drafts and publishes). */
    consents: {
      list: (query: AdminConsentQuery = {}, signal?: AbortSignal) =>
        adminRequest<AdminConsentRecordPage>("/admin/consents", { query: { ...query }, signal }),

      get: (id: string, signal?: AbortSignal) =>
        adminRequest<AdminConsentRecordDetail>(`/admin/consents/${id}`, { signal }),

      create: (body: ConsentRecordCreate) =>
        adminRequest<AdminConsentRecordDetail>("/admin/consents", { method: "POST", body }),

      update: (id: string, body: ConsentRecordUpdate) =>
        adminRequest<AdminConsentRecordDetail>(`/admin/consents/${id}`, { method: "PATCH", body }),
    },

    /** Step 15j: compliance registers (analyst+ reads; manager+ writes; no deletes). */
    compliance: {
      listProcessing: (query: ProcessingRecordQuery = {}, signal?: AbortSignal) =>
        adminRequest<ProcessingRecordPage>("/admin/compliance/processing-records", {
          query: { ...query },
          signal,
        }),

      getProcessing: (id: string, signal?: AbortSignal) =>
        adminRequest<ProcessingRecordDetail>(`/admin/compliance/processing-records/${id}`, { signal }),

      createProcessing: (body: ProcessingRecordCreate) =>
        adminRequest<ProcessingRecordDetail>("/admin/compliance/processing-records", {
          method: "POST",
          body,
        }),

      updateProcessing: (id: string, body: ProcessingRecordUpdate) =>
        adminRequest<ProcessingRecordDetail>(`/admin/compliance/processing-records/${id}`, {
          method: "PATCH",
          body,
        }),

      listVendors: (query: VendorQuery = {}, signal?: AbortSignal) =>
        adminRequest<VendorPage>("/admin/compliance/vendors", { query: { ...query }, signal }),

      getVendor: (id: string, signal?: AbortSignal) =>
        adminRequest<VendorDetail>(`/admin/compliance/vendors/${id}`, { signal }),

      createVendor: (body: VendorCreate) =>
        adminRequest<VendorDetail>("/admin/compliance/vendors", { method: "POST", body }),

      updateVendor: (id: string, body: VendorUpdate) =>
        adminRequest<VendorDetail>(`/admin/compliance/vendors/${id}`, { method: "PATCH", body }),

      listDpias: (query: DpiaQuery = {}, signal?: AbortSignal) =>
        adminRequest<DpiaPage>("/admin/compliance/dpias", { query: { ...query }, signal }),

      getDpia: (id: string, signal?: AbortSignal) =>
        adminRequest<DpiaDetail>(`/admin/compliance/dpias/${id}`, { signal }),

      createDpia: (body: DpiaCreate) =>
        adminRequest<DpiaDetail>("/admin/compliance/dpias", { method: "POST", body }),

      /** The author cannot decide their own DPIA (409 SELF_ACTION). */
      updateDpia: (id: string, body: DpiaUpdate) =>
        adminRequest<DpiaDetail>(`/admin/compliance/dpias/${id}`, { method: "PATCH", body }),

      /** Step 15k: counts for the summary strip (analyst+). */
      overview: (signal?: AbortSignal) =>
        adminRequest<ComplianceOverview>("/admin/compliance/overview", { signal }),

      listIncidents: (query: ComplianceIncidentQuery = {}, signal?: AbortSignal) =>
        adminRequest<ComplianceIncidentPage>("/admin/compliance/incidents", {
          query: { ...query },
          signal,
        }),

      getIncident: (id: string, signal?: AbortSignal) =>
        adminRequest<ComplianceIncidentDetail>(`/admin/compliance/incidents/${id}`, { signal }),

      /** Support and above: the regulator clock starts at `aware_at`. */
      reportIncident: (body: ComplianceIncidentCreate) =>
        adminRequest<ComplianceIncidentDetail>("/admin/compliance/incidents", { method: "POST", body }),

      /** Closing a notifiable incident needs `regulator_notified_at` (409 NOTIFICATION_MISSING). */
      updateIncident: (id: string, body: ComplianceIncidentUpdate) =>
        adminRequest<ComplianceIncidentDetail>(`/admin/compliance/incidents/${id}`, {
          method: "PATCH",
          body,
        }),

      listHolds: (query: LegalHoldQuery = {}, signal?: AbortSignal) =>
        adminRequest<LegalHoldPage>("/admin/compliance/legal-holds", { query: { ...query }, signal }),

      getHold: (id: string, signal?: AbortSignal) =>
        adminRequest<LegalHoldDetail>(`/admin/compliance/legal-holds/${id}`, { signal }),

      placeHold: (body: LegalHoldCreate) =>
        adminRequest<LegalHoldDetail>("/admin/compliance/legal-holds", { method: "POST", body }),

      /** A hold is released once (a second release is 409 INVALID_STATE). */
      releaseHold: (id: string, reason: string) =>
        adminRequest<LegalHoldDetail>(`/admin/compliance/legal-holds/${id}/release`, {
          method: "POST",
          body: { reason },
        }),

      listTrainings: (query: TrainingQuery = {}, signal?: AbortSignal) =>
        adminRequest<TrainingPage>("/admin/compliance/trainings", { query: { ...query }, signal }),

      createTraining: (body: TrainingCreate) =>
        adminRequest<TrainingRead>("/admin/compliance/trainings", { method: "POST", body }),

      updateTraining: (id: string, body: TrainingUpdate) =>
        adminRequest<TrainingRead>(`/admin/compliance/trainings/${id}`, { method: "PATCH", body }),

      listCalendar: (query: CalendarQuery = {}, signal?: AbortSignal) =>
        adminRequest<CalendarPage>("/admin/compliance/calendar", { query: { ...query }, signal }),

      createCalendarItem: (body: CalendarItemCreate) =>
        adminRequest<CalendarItemRead>("/admin/compliance/calendar", { method: "POST", body }),

      updateCalendarItem: (id: string, body: CalendarItemUpdate) =>
        adminRequest<CalendarItemRead>(`/admin/compliance/calendar/${id}`, { method: "PATCH", body }),
    },

    /** Step 15l: feature flags (manager+ writes) and platform limits (super admin writes). */
    config: {
      listFlags: (query: FeatureFlagQuery = {}, signal?: AbortSignal) =>
        adminRequest<FeatureFlagPage>("/admin/config/flags", { query: { ...query }, signal }),

      getFlag: (id: string, signal?: AbortSignal) =>
        adminRequest<FeatureFlagDetail>(`/admin/config/flags/${id}`, { signal }),

      /** A taken key is 409 KEY_TAKEN. */
      createFlag: (body: FeatureFlagCreate) =>
        adminRequest<FeatureFlagDetail>("/admin/config/flags", { method: "POST", body }),

      updateFlag: (id: string, body: FeatureFlagUpdate) =>
        adminRequest<FeatureFlagDetail>(`/admin/config/flags/${id}`, { method: "PATCH", body }),

      listLimits: (query: PlatformLimitQuery = {}, signal?: AbortSignal) =>
        adminRequest<PlatformLimitPage>("/admin/config/limits", { query: { ...query }, signal }),

      getLimit: (id: string, signal?: AbortSignal) =>
        adminRequest<PlatformLimitDetail>(`/admin/config/limits/${id}`, { signal }),

      createLimit: (body: PlatformLimitCreate) =>
        adminRequest<PlatformLimitDetail>("/admin/config/limits", { method: "POST", body }),

      updateLimit: (id: string, body: PlatformLimitUpdate) =>
        adminRequest<PlatformLimitDetail>(`/admin/config/limits/${id}`, { method: "PATCH", body }),
    },

    /** Step 15m: integration providers and webhook endpoints (analyst+ reads; manager+ writes). */
    integrations: {
      listProviders: (query: ProviderQuery = {}, signal?: AbortSignal) =>
        adminRequest<ProviderPage>("/admin/integrations/providers", { query: { ...query }, signal }),

      getProvider: (id: string, signal?: AbortSignal) =>
        adminRequest<ProviderDetail>(`/admin/integrations/providers/${id}`, { signal }),

      createProvider: (body: ProviderCreate) =>
        adminRequest<ProviderDetail>("/admin/integrations/providers", { method: "POST", body }),

      updateProvider: (id: string, body: ProviderUpdate) =>
        adminRequest<ProviderDetail>(`/admin/integrations/providers/${id}`, { method: "PATCH", body }),

      /** `secret_ref` is write-only: reads only say whether it is set (`secret_ref_set`). */
      listWebhooks: (query: WebhookQuery = {}, signal?: AbortSignal) =>
        adminRequest<WebhookPage>("/admin/integrations/webhooks", { query: { ...query }, signal }),

      getWebhook: (id: string, signal?: AbortSignal) =>
        adminRequest<WebhookDetail>(`/admin/integrations/webhooks/${id}`, { signal }),

      createWebhook: (body: WebhookCreate) =>
        adminRequest<WebhookDetail>("/admin/integrations/webhooks", { method: "POST", body }),

      updateWebhook: (id: string, body: WebhookUpdate) =>
        adminRequest<WebhookDetail>(`/admin/integrations/webhooks/${id}`, { method: "PATCH", body }),
    },

    /**
     * Step 15m: system status. Analyst+ reads; support+ records health,
     * incidents and alerts; manager+ adds and renames services.
     */
    system: {
      summary: (signal?: AbortSignal) => adminRequest<SystemSummary>("/admin/system/summary", { signal }),

      listServices: (query: SystemServiceQuery = {}, signal?: AbortSignal) =>
        adminRequest<SystemServicePage>("/admin/system/services", { query: { ...query }, signal }),

      getService: (id: string, signal?: AbortSignal) =>
        adminRequest<SystemServiceDetail>(`/admin/system/services/${id}`, { signal }),

      createService: (body: SystemServiceCreate) =>
        adminRequest<SystemServiceDetail>("/admin/system/services", { method: "POST", body }),

      updateService: (id: string, body: SystemServiceUpdate) =>
        adminRequest<SystemServiceDetail>(`/admin/system/services/${id}`, { method: "PATCH", body }),

      recordHealth: (id: string, body: SystemServiceHealthUpdate) =>
        adminRequest<SystemServiceDetail>(`/admin/system/services/${id}/health`, {
          method: "PATCH",
          body,
        }),

      listIncidents: (query: SystemIncidentQuery = {}, signal?: AbortSignal) =>
        adminRequest<SystemIncidentPage>("/admin/system/incidents", { query: { ...query }, signal }),

      getIncident: (id: string, signal?: AbortSignal) =>
        adminRequest<SystemIncidentDetail>(`/admin/system/incidents/${id}`, { signal }),

      openIncident: (body: SystemIncidentCreate) =>
        adminRequest<SystemIncidentDetail>("/admin/system/incidents", { method: "POST", body }),

      /** `state: resolved` resolves it; resolved is final (409 INVALID_STATE). */
      updateIncident: (id: string, body: SystemIncidentUpdate) =>
        adminRequest<SystemIncidentDetail>(`/admin/system/incidents/${id}`, { method: "PATCH", body }),

      listAlerts: (query: SystemAlertQuery = {}, signal?: AbortSignal) =>
        adminRequest<SystemAlertPage>("/admin/system/alerts", { query: { ...query }, signal }),

      getAlert: (id: string, signal?: AbortSignal) =>
        adminRequest<SystemAlertDetail>(`/admin/system/alerts/${id}`, { signal }),

      raiseAlert: (body: SystemAlertCreate) =>
        adminRequest<SystemAlertDetail>("/admin/system/alerts", { method: "POST", body }),

      /** firing -> acknowledged -> resolved (or firing -> resolved); resolved is final. */
      updateAlert: (id: string, body: SystemAlertUpdate) =>
        adminRequest<SystemAlertDetail>(`/admin/system/alerts/${id}`, { method: "PATCH", body }),
    },

    /**
     * Step 15n: grants and programmes. Analyst+ reads; support+ creates and
     * edits drafts / items under review; manager+ publishes (active), pauses,
     * archives and changes live listings. No deletes.
     */
    opportunities: {
      list: (query: OpportunityQuery = {}, signal?: AbortSignal) =>
        adminRequest<OpportunityPage>("/admin/opportunities", { query: { ...query }, signal }),

      get: (id: string, signal?: AbortSignal) =>
        adminRequest<OpportunityDetail>(`/admin/opportunities/${id}`, { signal }),

      /** Starts as `draft` or `under_review`; a manager then sets `status: active`. */
      create: (body: OpportunityCreate) =>
        adminRequest<OpportunityDetail>("/admin/opportunities", { method: "POST", body }),

      update: (id: string, body: OpportunityUpdate) =>
        adminRequest<OpportunityDetail>(`/admin/opportunities/${id}`, { method: "PATCH", body }),
    },

    /**
     * Step 15n: matching rules and fairness measurements. Analyst+ reads;
     * manager+ writes. A registry only: nothing re-ranks from these yet.
     */
    matching: {
      listRules: (query: MatchingRuleQuery = {}, signal?: AbortSignal) =>
        adminRequest<MatchingRulePage>("/admin/matching/rules", { query: { ...query }, signal }),

      getRule: (id: string, signal?: AbortSignal) =>
        adminRequest<MatchingRuleDetail>(`/admin/matching/rules/${id}`, { signal }),

      createRule: (body: MatchingRuleCreate) =>
        adminRequest<MatchingRuleDetail>("/admin/matching/rules", { method: "POST", body }),

      updateRule: (id: string, body: MatchingRuleUpdate) =>
        adminRequest<MatchingRuleDetail>(`/admin/matching/rules/${id}`, { method: "PATCH", body }),

      /** All or nothing; unchanged weights are skipped; 409 when nothing changes. */
      calibrate: (body: MatchingCalibration) =>
        adminRequest<MatchingCalibrationResult>("/admin/matching/rules/calibrate", {
          method: "POST",
          body,
        }),

      listMetrics: (query: FairnessMetricQuery = {}, signal?: AbortSignal) =>
        adminRequest<FairnessMetricPage>("/admin/matching/fairness-metrics", {
          query: { ...query },
          signal,
        }),

      recordMetric: (body: FairnessMetricCreate) =>
        adminRequest<FairnessMetricRead>("/admin/matching/fairness-metrics", { method: "POST", body }),
    },

    /**
     * Step 15o: AI quality. Analyst+ reads; support+ opens reviews; manager+
     * claims, decides, closes, views the blinded output (audited on every
     * call) and manages the model registry. Decisions are recorded only.
     */
    aiQuality: {
      overview: (signal?: AbortSignal) =>
        adminRequest<AiQualityOverview>("/admin/ai-quality/overview", { signal }),

      listReviews: (query: AiReviewQuery = {}, signal?: AbortSignal) =>
        adminRequest<AiReviewPage>("/admin/ai-quality/reviews", { query: { ...query }, signal }),

      getReview: (id: string, signal?: AbortSignal) =>
        adminRequest<AiReviewDetail>(`/admin/ai-quality/reviews/${id}`, { signal }),

      openReview: (body: AiReviewCreate) =>
        adminRequest<AiReviewDetail>("/admin/ai-quality/reviews", { method: "POST", body }),

      /** Writes a sensitive-access audit row each time; call only on an explicit request. */
      reviewSubject: (id: string, signal?: AbortSignal) =>
        adminRequest<AiReviewSubjectView>(`/admin/ai-quality/reviews/${id}/subject`, { signal }),

      claim: (id: string, reason: string) =>
        adminRequest<AiReviewDetail>(`/admin/ai-quality/reviews/${id}/claim`, {
          method: "POST",
          body: { reason },
        }),

      decide: (id: string, body: AiReviewDecide) =>
        adminRequest<AiReviewDetail>(`/admin/ai-quality/reviews/${id}/decision`, {
          method: "POST",
          body,
        }),

      close: (id: string, reason: string) =>
        adminRequest<AiReviewDetail>(`/admin/ai-quality/reviews/${id}/close`, {
          method: "POST",
          body: { reason },
        }),

      listModels: (query: AiModelQuery = {}, signal?: AbortSignal) =>
        adminRequest<AiModelPage>("/admin/ai-quality/models", { query: { ...query }, signal }),

      createModel: (body: AiModelCreate) =>
        adminRequest<AiModelRead>("/admin/ai-quality/models", { method: "POST", body }),

      updateModel: (id: string, body: AiModelUpdate) =>
        adminRequest<AiModelRead>(`/admin/ai-quality/models/${id}`, { method: "PATCH", body }),
    },

    /**
     * Step 15p: content library. Analyst+ reads; support+ creates, edits
     * drafts / items under review and adds versions; manager+ publishes,
     * archives and changes published items. Bodies change only by versions.
     */
    content: {
      list: (query: ContentQuery = {}, signal?: AbortSignal) =>
        adminRequest<ContentItemPage>("/admin/content", { query: { ...query }, signal }),

      get: (id: string, signal?: AbortSignal) =>
        adminRequest<ContentItemDetail>(`/admin/content/${id}`, { signal }),

      create: (body: ContentItemCreate) =>
        adminRequest<ContentItemDetail>("/admin/content", { method: "POST", body }),

      update: (id: string, body: ContentItemUpdate) =>
        adminRequest<ContentItemDetail>(`/admin/content/${id}`, { method: "PATCH", body }),

      addVersion: (id: string, body: ContentVersionCreate) =>
        adminRequest<ContentVersionRead>(`/admin/content/${id}/versions`, { method: "POST", body }),

      getVersion: (id: string, versionId: string, signal?: AbortSignal) =>
        adminRequest<ContentVersionRead>(`/admin/content/${id}/versions/${versionId}`, { signal }),
    },

    /**
     * Step 15q: dashboard, analytics and notifications (analyst+). Totals are
     * computed on request; the only write is "Mark all read", which takes an
     * empty body (the read time is the server's, the row the caller's).
     */
    insights: {
      dashboard: (signal?: AbortSignal) => adminRequest<AdminDashboard>("/admin/dashboard", { signal }),

      analytics: (range?: AdminAnalyticsRange, signal?: AbortSignal) =>
        adminRequest<AdminAnalytics>("/admin/analytics", { query: { range }, signal }),

      notifications: (category?: AdminNotificationTab, signal?: AbortSignal) =>
        adminRequest<AdminNotificationPage>("/admin/notifications", { query: { category }, signal }),

      markAllRead: () =>
        adminRequest<AdminNotificationPage>("/admin/notifications/read-all", { method: "POST", body: {} }),
    },

    /** Step 15c organizations: reads support+, writes manager+ (reason required). */
    organizations: {
      list: (query: AdminOrgQuery = {}, signal?: AbortSignal) =>
        adminRequest<AdminOrgPage>("/admin/organizations", { query: { ...query }, signal }),

      get: (orgId: string, signal?: AbortSignal) =>
        adminRequest<AdminOrgDetail>(`/admin/organizations/${orgId}`, { signal }),

      suspend: (orgId: string, reason: string) =>
        adminRequest<AdminOrgDetail>(`/admin/organizations/${orgId}/suspend`, {
          method: "POST",
          body: { reason },
        }),

      restore: (orgId: string, reason: string) =>
        adminRequest<AdminOrgDetail>(`/admin/organizations/${orgId}/restore`, {
          method: "POST",
          body: { reason },
        }),

      setVerification: (orgId: string, body: AdminOrgVerificationUpdate) =>
        adminRequest<AdminOrgDetail>(`/admin/organizations/${orgId}/verification`, {
          method: "POST",
          body,
        }),
    },
  },
};
