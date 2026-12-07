'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  DropdownMenu,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { useCareerResource, errorLabel } from '@/components/career-data';
import { fieldErrorsFrom } from '@/components/async-state';
import { useAuth } from '@/lib/auth-context';
import { exportResumeAsPdf, exportResumeAsDocx } from '@/lib/resume-export';
import { ResumeProfileWizardModal } from '@/components/resume-profile-wizard';
import { ResumeEditorSkeletonContent } from './loading';

const SECTIONS = ['Summary', 'Experience', 'Education', 'Skills', 'Projects'] as const;
type SectionName = (typeof SECTIONS)[number];

interface ExperienceDraft {
  role_title: string;
  company: string;
  period_label: string;
  bulletsText: string;
}

interface EducationDraft {
  degree: string;
  school: string;
  year_label: string;
}

interface SkillItem {
  id: string;
  name: string;
}

interface UserContact {
  display_name: string;
  email: string;
  phone: string;
  location: string;
  linkedin_url: string;
  github_url: string;
}

function ResumeEditorContent() {
  const params = useParams();
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast } = useToast();
  const resumeId = typeof params?.resumeId === 'string' ? params.resumeId : '';

  const resource = useCareerResource(
    resumeId ? `resume:${resumeId}` : '',
    (signal) => api.resumes.get(resumeId, signal)
  );

  const [activeSection, setActiveSection] = useState<SectionName>('Summary');
  const [title, setTitle] = useState('');
  const [targetRole, setTargetRole] = useState('');
  const [summaryText, setSummaryText] = useState('');
  const [experiences, setExperiences] = useState<ExperienceDraft[]>([]);
  const [education, setEducation] = useState<EducationDraft[]>([]);
  const [selectedSkills, setSelectedSkills] = useState<SkillItem[]>([]);

  const [skillQuery, setSkillQuery] = useState('');
  const [skillOptions, setSkillOptions] = useState<SkillItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [previewOpen, setPreviewOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [userContact, setUserContact] = useState<UserContact | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    Promise.all([
      api.users.me(ctrl.signal).catch(() => null),
      api.talentProfile.me(ctrl.signal).catch(() => null),
    ]).then(([u, tp]) => {
      if (ctrl.signal.aborted || !u) return;
      setUserContact({
        display_name: u.display_name || '',
        email: u.email || '',
        phone: u.phone || '',
        location: tp?.current_location || u.region || '',
        linkedin_url: u.linkedin_url || '',
        github_url: u.github_url || '',
      });
    });
    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    const r = resource.data;
    if (!r) return;
    setTitle(r.title || '');
    setTargetRole(r.target_role || '');
    setSummaryText(r.summary || '');
    setExperiences(
      (r.experiences || []).map((e) => ({
        role_title: e.role_title || '',
        company: e.company || '',
        period_label: e.period_label || '',
        bulletsText: (e.bullets || []).join('\n'),
      }))
    );
    setEducation(
      (r.education || []).map((ed) => ({
        degree: ed.degree || '',
        school: ed.school || '',
        year_label: ed.year_label || '',
      }))
    );
    setSelectedSkills(r.skills || []);
  }, [resource.data]);

  useEffect(() => {
    if (activeSection !== 'Skills') return;
    const ctrl = new AbortController();
    api.skills
      .search({ q: skillQuery.trim() || undefined, limit: 20, signal: ctrl.signal } as never)
      .then((rows) => setSkillOptions((rows || []) as SkillItem[]))
      .catch(() => {});
    return () => ctrl.abort();
  }, [activeSection, skillQuery]);

  const handleSaveActive = async () => {
    if (!resumeId) return;
    setSaving(true);
    setSaveError('');
    setFieldErrors({});
    try {
      if (activeSection === 'Summary') {
        await api.resumes.update(resumeId, {
          title: title.trim() || 'Untitled Resume',
          target_role: targetRole.trim() || null,
          summary: summaryText.trim() || null,
        });
      } else if (activeSection === 'Experience') {
        await api.resumes.replaceExperiences(resumeId, {
          items: experiences.map((e) => ({
            role_title: e.role_title.trim(),
            company: e.company.trim(),
            period_label: e.period_label.trim() || null,
            bullets: e.bulletsText
              .split('\n')
              .map((b) => b.trim())
              .filter(Boolean),
          })),
        });
      } else if (activeSection === 'Education') {
        await api.resumes.replaceEducation(resumeId, {
          items: education.map((ed) => ({
            degree: ed.degree.trim(),
            school: ed.school.trim(),
            year_label: ed.year_label.trim() || null,
          })),
        });
      } else if (activeSection === 'Skills') {
        await api.resumes.replaceSkills(resumeId, {
          skill_ids: selectedSkills.map((s) => s.id),
        });
      }
      resource.reload();
      toast({ title: `${activeSection} changes saved.` });
    } catch (err) {
      setFieldErrors(fieldErrorsFrom(err) as Record<string, string>);
      const msg = errorLabel(err);
      setSaveError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setSaving(false);
    }
  };

  const buildLiveResumePayload = () => ({
    title: title.trim() || 'Untitled Resume',
    target_role: targetRole.trim() || null,
    summary: summaryText.trim() || null,
    experiences: experiences.map((e) => ({
      role_title: e.role_title.trim(),
      company: e.company.trim(),
      period_label: e.period_label.trim() || null,
      bullets: (e.bulletsText || '')
        .split('\n')
        .map((b) => b.trim())
        .filter(Boolean),
    })),
    education: education.map((ed) => ({
      degree: ed.degree.trim(),
      school: ed.school.trim(),
      year_label: ed.year_label.trim() || null,
    })),
    skills: selectedSkills,
  });

  const handleExportPdf = async () => {
    if (!resumeId) return;
    setExporting(true);
    setSaveError('');
    try {
      const data = await api.resumes.exportJson(resumeId);
      exportResumeAsPdf(data, userContact as never);
    } catch (err) {
      setSaveError(errorLabel(err));
    } finally {
      setExporting(false);
    }
  };

  const handleExportDocx = async () => {
    if (!resumeId) return;
    setExporting(true);
    setSaveError('');
    try {
      const data = await api.resumes.exportJson(resumeId);
      await exportResumeAsDocx(data, userContact as never);
    } catch (err) {
      setSaveError(errorLabel(err));
    } finally {
      setExporting(false);
    }
  };

  const addExperience = () => {
    setExperiences((prev) => [
      ...prev,
      { role_title: '', company: '', period_label: '', bulletsText: '' },
    ]);
  };

  const moveItem = <T,>(
    list: T[],
    setter: React.Dispatch<React.SetStateAction<T[]>>,
    idx: number,
    dir: number
  ) => {
    const target = idx + dir;
    if (target < 0 || target >= list.length) return;
    const copy = [...list];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    setter(copy);
  };

  const addSkill = (skill: SkillItem) => {
    if (selectedSkills.some((s) => s.id === skill.id)) return;
    setSelectedSkills((prev) => [...prev, skill]);
  };

  const removeSkill = (id: string) => {
    setSelectedSkills((prev) => prev.filter((s) => s.id !== id));
  };

  const resume = resource.data;
  const livePayload = buildLiveResumePayload();

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {resource.loading ? (
        <ResumeEditorSkeletonContent />
      ) : resource.error ? (
        <div className="space-y-6" style={{ paddingBottom: 40 }}>
          <PageHeader
            title="Resume Editor"
            breadcrumbs={[
              { label: 'Resumes', href: '/jobseeker/resumes' },
              { label: 'Editor' },
            ]}
          />
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={resource.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load resume:</strong> {errorLabel(resource.error)}
          </Banner>
        </div>
      ) : !resume ? (
        <div className="space-y-6" style={{ paddingBottom: 40 }}>
          <PageHeader
            title="Resume not found"
            breadcrumbs={[
              { label: 'Resumes', href: '/jobseeker/resumes' },
              { label: 'Not found' },
            ]}
          />
          <Card>
            <EmptyState
              icon="documents"
              title="Resume not found"
              description="This resume may have been deleted or belongs to another account."
              actionLabel="Back to Resumes"
              actionHref="/jobseeker/resumes"
            />
          </Card>
        </div>
      ) : (
        <div className="space-y-6" style={{ paddingBottom: 40 }}>
          <PageHeader
            title={resume.title}
            subtitle={`Target: ${resume.target_role || 'No target role set'}`}
            breadcrumbs={[
              { label: 'Resumes', href: '/jobseeker/resumes' },
              { label: resume.title },
            ]}
            actions={
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <Badge variant={resume.ats_score != null ? 'soft' : 'neutral'}>
                  ATS Score: {resume.ats_score != null ? `${resume.ats_score}%` : 'Not scored'}
                </Badge>
                <Button variant="ghost" className="fm-btn--sm" onClick={() => setWizardOpen(true)}>
                  <Icon name="readiness" size={14} />
                  Generate from Profile
                </Button>
                <Button variant="ghost" className="fm-btn--sm" onClick={() => setPreviewOpen(true)}>
                  <Icon name="documents" size={14} />
                  Preview
                </Button>
                <Link href={`/jobseeker/resumes/${resume.id}/tailor`} className="fm-btn fm-btn--ghost fm-btn--sm">
                  Tailor to Job
                </Link>
                <Link href={`/jobseeker/resumes/${resume.id}/ats`} className="fm-btn fm-btn--ghost fm-btn--sm">
                  ATS Scan Breakdown
                </Link>
                <DropdownMenu
                  trigger={
                    <Button variant="ghost" className="fm-btn--sm" disabled={exporting}>
                      <Icon name="download" size={14} />
                      {exporting ? 'Exporting...' : 'Export'}
                    </Button>
                  }
                  items={[
                    { id: 'pdf', label: 'Export as PDF (.pdf)', icon: 'download', onSelect: handleExportPdf },
                    { id: 'docx', label: 'Export as Word (.docx)', icon: 'documents', onSelect: handleExportDocx },
                  ]}
                />
                {activeSection !== 'Projects' && (
                  <Button variant="primary" className="fm-btn--sm" onClick={handleSaveActive} disabled={saving}>
                    {saving ? 'Saving...' : `Save ${activeSection}`}
                  </Button>
                )}
              </div>
            }
          />

          {saveError && (
            <Banner>
              <strong>Save error:</strong> {saveError}
            </Banner>
          )}

          {/* 2-Column Editor Layout */}
          <div className="fm-row" style={{ alignItems: 'flex-start' }}>
            <aside style={{ flex: '1 1 220px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card>
                <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)', marginBottom: 10 }}>
                  Resume Sections
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {SECTIONS.map((sec) => {
                    const isCurrent = activeSection === sec;
                    return (
                      <button
                        key={sec}
                        type="button"
                        aria-current={isCurrent ? 'step' : undefined}
                        onClick={() => {
                          setActiveSection(sec);
                          setSaveError('');
                          setFieldErrors({});
                        }}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '10px 12px',
                          borderRadius: 'var(--fm-r-sm)',
                          border: `1px solid ${isCurrent ? 'var(--fm-green)' : 'var(--fm-border)'}`,
                          background: isCurrent ? 'var(--fm-green-soft)' : 'var(--fm-surface)',
                          color: isCurrent ? 'var(--fm-green-deep)' : 'var(--fm-ink)',
                          fontSize: 13,
                          fontWeight: 600,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          cursor: 'pointer',
                        }}
                      >
                        <span>{sec}</span>
                        {isCurrent && <Icon name="done" size={14} />}
                      </button>
                    );
                  })}
                </div>
              </Card>

              <Card variant="soft">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700, color: 'var(--fm-ink)', marginBottom: 6 }}>
                  <Icon name="readiness" size={15} />
                  Pro ATS Tip
                </div>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)', lineHeight: 1.55 }}>
                  Include measurable outcomes in your experience bullets (e.g. &ldquo;reduced drop-off by 22%&rdquo;).
                </p>
              </Card>
            </aside>

            <div style={{ flex: '3 1 540px', minWidth: 0 }}>
              {activeSection === 'Summary' && (
                <Card>
                  <div className="space-y-4">
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                      Resume Details &amp; Summary
                    </h2>
                    <div className="fm-row">
                      <div style={{ flex: '1 1 240px' }}>
                        <label htmlFor="edTitle" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                          Title
                        </label>
                        <input
                          id="edTitle"
                          type="text"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          className="fm-input"
                        />
                        {fieldErrors.title && (
                          <p role="alert" style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                            {fieldErrors.title}
                          </p>
                        )}
                      </div>
                      <div style={{ flex: '1 1 240px' }}>
                        <label htmlFor="edRole" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                          Target Role
                        </label>
                        <input
                          id="edRole"
                          type="text"
                          value={targetRole}
                          onChange={(e) => setTargetRole(e.target.value)}
                          className="fm-input"
                        />
                        {fieldErrors.target_role && (
                          <p role="alert" style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                            {fieldErrors.target_role}
                          </p>
                        )}
                      </div>
                    </div>
                    <div>
                      <label htmlFor="edSummary" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                        Professional Summary
                      </label>
                      <textarea
                        id="edSummary"
                        rows={5}
                        value={summaryText}
                        onChange={(e) => setSummaryText(e.target.value)}
                        placeholder="A 3-4 sentence hook highlighting your core focus, tenure, and biggest strengths..."
                        className="fm-textarea"
                      />
                      {fieldErrors.summary && (
                        <p role="alert" style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                          {fieldErrors.summary}
                        </p>
                      )}
                    </div>
                  </div>
                </Card>
              )}

              {activeSection === 'Experience' && (
                <Card>
                  <div className="space-y-4">
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                        Work Experience
                      </h2>
                      <Button variant="ghost" className="fm-btn--sm" onClick={addExperience}>
                        <Icon name="add" size={14} />
                        Add Role
                      </Button>
                    </div>

                    {experiences.length === 0 ? (
                      <EmptyState
                        icon="hiring"
                        title="No work experience added yet"
                        description='Click "Add Role" to add your experience and accomplishment bullets.'
                        actionLabel="Add Role"
                        onAction={addExperience}
                      />
                    ) : (
                      <div className="space-y-4">
                        {experiences.map((exp, idx) => (
                          <div
                            key={idx}
                            style={{
                              padding: 16,
                              borderRadius: 'var(--fm-r-sm)',
                              border: '1px solid var(--fm-border)',
                              background: 'var(--fm-bg)',
                            }}
                            className="space-y-3"
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <strong style={{ fontSize: 13, color: 'var(--fm-ink)' }}>Role #{idx + 1}</strong>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <Button
                                  variant="ghost"
                                  className="fm-btn--sm"
                                  disabled={idx === 0}
                                  onClick={() => moveItem(experiences, setExperiences, idx, -1)}
                                  aria-label="Move experience up"
                                >
                                  Up
                                </Button>
                                <Button
                                  variant="ghost"
                                  className="fm-btn--sm"
                                  disabled={idx === experiences.length - 1}
                                  onClick={() => moveItem(experiences, setExperiences, idx, 1)}
                                  aria-label="Move experience down"
                                >
                                  Down
                                </Button>
                                <Button
                                  variant="ghost"
                                  className="fm-btn--sm"
                                  onClick={() => setExperiences((prev) => prev.filter((_, i) => i !== idx))}
                                  aria-label="Remove experience"
                                >
                                  <Icon name="delete" size={13} />
                                </Button>
                              </div>
                            </div>

                            <div className="fm-row">
                              <input
                                type="text"
                                placeholder="Role title *"
                                value={exp.role_title}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setExperiences((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, role_title: val } : x))
                                  );
                                }}
                                className="fm-input"
                                style={{ flex: '1 1 180px' }}
                              />
                              <input
                                type="text"
                                placeholder="Company *"
                                value={exp.company}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setExperiences((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, company: val } : x))
                                  );
                                }}
                                className="fm-input"
                                style={{ flex: '1 1 180px' }}
                              />
                              <input
                                type="text"
                                placeholder="Period (e.g. 2022 - Present)"
                                value={exp.period_label}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setExperiences((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, period_label: val } : x))
                                  );
                                }}
                                className="fm-input"
                                style={{ flex: '1 1 160px' }}
                              />
                            </div>

                            <textarea
                              rows={3}
                              placeholder="One accomplishment bullet per line..."
                              value={exp.bulletsText}
                              onChange={(e) => {
                                const val = e.target.value;
                                setExperiences((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, bulletsText: val } : x))
                                );
                              }}
                              className="fm-textarea"
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </Card>
              )}

              {activeSection === 'Education' && (
                <Card>
                  <div className="space-y-4">
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                        Education
                      </h2>
                      <Button
                        variant="ghost"
                        className="fm-btn--sm"
                        onClick={() =>
                          setEducation((prev) => [...prev, { degree: '', school: '', year_label: '' }])
                        }
                      >
                        <Icon name="add" size={14} />
                        Add Education
                      </Button>
                    </div>

                    {education.length === 0 ? (
                      <EmptyState
                        icon="documents"
                        title="No education entries yet"
                        description='Click "Add Education" to add a degree or certification.'
                        actionLabel="Add Education"
                        onAction={() =>
                          setEducation((prev) => [...prev, { degree: '', school: '', year_label: '' }])
                        }
                      />
                    ) : (
                      <div className="space-y-3">
                        {education.map((edu, idx) => (
                          <div
                            key={idx}
                            style={{
                              padding: 16,
                              borderRadius: 'var(--fm-r-sm)',
                              border: '1px solid var(--fm-border)',
                              background: 'var(--fm-bg)',
                            }}
                            className="space-y-3"
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <strong style={{ fontSize: 13, color: 'var(--fm-ink)' }}>Entry #{idx + 1}</strong>
                              <Button
                                variant="ghost"
                                className="fm-btn--sm"
                                onClick={() => setEducation((prev) => prev.filter((_, i) => i !== idx))}
                                aria-label="Remove education"
                              >
                                <Icon name="delete" size={13} />
                              </Button>
                            </div>
                            <div className="fm-row">
                              <input
                                type="text"
                                placeholder="Degree *"
                                value={edu.degree}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setEducation((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, degree: val } : x))
                                  );
                                }}
                                className="fm-input"
                                style={{ flex: '1 1 180px' }}
                              />
                              <input
                                type="text"
                                placeholder="School / University *"
                                value={edu.school}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setEducation((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, school: val } : x))
                                  );
                                }}
                                className="fm-input"
                                style={{ flex: '1 1 180px' }}
                              />
                              <input
                                type="text"
                                placeholder="Year (e.g. 2016 - 2020)"
                                value={edu.year_label}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setEducation((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, year_label: val } : x))
                                  );
                                }}
                                className="fm-input"
                                style={{ flex: '1 1 160px' }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </Card>
              )}

              {activeSection === 'Skills' && (
                <Card>
                  <div className="space-y-4">
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                      Skills &amp; Core Competencies
                    </h2>

                    <input
                      type="text"
                      aria-label="Search platform skills"
                      value={skillQuery}
                      onChange={(e) => setSkillQuery(e.target.value)}
                      placeholder="Search platform skills (e.g. Python, Figma, React)..."
                      className="fm-input"
                    />

                    {skillOptions.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {skillOptions
                          .filter((opt) => !selectedSkills.some((s) => s.id === opt.id))
                          .map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => addSkill(opt)}
                              className="fm-chip"
                            >
                              <Icon name="add" size={12} />
                              {opt.name}
                            </button>
                          ))}
                      </div>
                    )}

                    <div style={{ paddingTop: 12, borderTop: '1px solid var(--fm-border)' }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 8 }}>
                        Selected Skills ({selectedSkills.length})
                      </div>
                      {selectedSkills.length === 0 ? (
                        <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>No skills selected yet.</p>
                      ) : (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {selectedSkills.map((skill) => (
                            <span
                              key={skill.id}
                              className="fm-chip fm-chip--active"
                            >
                              <span>{skill.name}</span>
                              <button
                                type="button"
                                onClick={() => removeSkill(skill.id)}
                                aria-label={`Remove ${skill.name}`}
                                style={{
                                  background: 'transparent',
                                  border: 'none',
                                  color: 'inherit',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  padding: 0,
                                }}
                              >
                                <Icon name="close" size={12} />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </Card>
              )}

              {activeSection === 'Projects' && (
                <Card>
                  <EmptyState
                    icon="documents"
                    title="Key Case Studies & Projects"
                    description="The Projects section is not supported in the resume schema yet. Use Experience bullets to highlight key projects and measurable outcomes."
                    actionLabel="Go to Experience"
                    onAction={() => setActiveSection('Experience')}
                  />
                </Card>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Smooth Resume Preview Modal */}
      <Modal
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        title={livePayload.title}
        description={livePayload.target_role || undefined}
        footer={
          <>
            <Button variant="ghost" className="fm-btn--sm" disabled={exporting} onClick={handleExportPdf}>
              <Icon name="download" size={14} />
              Export PDF
            </Button>
            <Button variant="ghost" className="fm-btn--sm" disabled={exporting} onClick={handleExportDocx}>
              <Icon name="documents" size={14} />
              Export DOCX
            </Button>
            <Button variant="primary" className="fm-btn--sm" onClick={() => setPreviewOpen(false)}>
              Close
            </Button>
          </>
        }
      >
        <div className="space-y-4" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>
          {userContact && (
            <div style={{ color: 'var(--fm-muted)' }}>
              {[
                userContact.display_name,
                userContact.email,
                userContact.phone,
                userContact.location,
                userContact.linkedin_url,
                userContact.github_url,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          )}
          {livePayload.summary && (
            <div>
              <div style={{ fontWeight: 700, color: 'var(--fm-ink)', marginBottom: 4 }}>Summary</div>
              <p style={{ margin: 0, color: 'var(--fm-muted)', whiteSpace: 'pre-wrap' }}>{livePayload.summary}</p>
            </div>
          )}
          {livePayload.skills.length > 0 && (
            <div>
              <div style={{ fontWeight: 700, color: 'var(--fm-ink)', marginBottom: 6 }}>Skills</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {livePayload.skills.map((s) => (
                  <Badge key={s.id} variant="neutral">
                    {s.name}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      <ResumeProfileWizardModal
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        resumeId={resumeId}
        currentResume={{
          title,
          targetRole,
          summaryText,
          experiences,
          education,
          selectedSkills,
        }}
        onApplied={() => {
          resource.reload();
          toast({ title: 'Resume generated from your profile and saved.' });
        }}
      />
    </AppShell>
  );
}

export default function ResumeEditorPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><ResumeEditorSkeletonContent /></AppShell>}>
        <ResumeEditorContent />
      </Suspense>
    </ToastProvider>
  );
}
