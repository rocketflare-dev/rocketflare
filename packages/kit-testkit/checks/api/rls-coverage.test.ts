/**
 * Row-level security coverage over the app's database (`../../src/conformance/rls-coverage.ts`), a
 * kit check: run in the kit and in every app. Harm: no app input, no exemption.
 */
import { describeRlsCoverage } from '../../src/conformance/rls-coverage'

describeRlsCoverage()
