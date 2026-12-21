package com.kpi.praxedo;

import static org.assertj.core.api.Assertions.assertThat;

import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.Test;

import com.kpi.praxedo.flow.Flow;
import com.kpi.praxedo.notify.Notification;
import com.kpi.praxedo.run.Run;
import com.kpi.praxedo.run.RunLog;

/**
 * Le schéma est mis à jour automatiquement (ddl-auto=update). Un nouveau champ primitif (boolean, int...)
 * devient une colonne "not null" que PostgreSQL refuse d'ajouter à une table qui a déjà des lignes :
 * la colonne manque alors et toutes les requêtes sur la table renvoient 500.
 * Les nouveaux champs doivent donc être des types objet (Boolean, Integer...).
 */
class SchemaUpgradeSafetyTest {

    /** Champs primitifs présents depuis la création de la table (donc sans risque). */
    private static final Set<String> ORIGINAL_PRIMITIVES = Set.of("Run.stepsDone", "Notification.readFlag");

    @Test
    void newEntityFieldsAreNullable() {
        List<String> offenders = new ArrayList<>();
        for (Class<?> entity : List.of(Flow.class, Run.class, RunLog.class, Notification.class)) {
            for (Field f : entity.getDeclaredFields()) {
                if (Modifier.isStatic(f.getModifiers()) || !f.getType().isPrimitive()) {
                    continue;
                }
                String name = entity.getSimpleName() + "." + f.getName();
                if (!ORIGINAL_PRIMITIVES.contains(name)) {
                    offenders.add(name);
                }
            }
        }
        assertThat(offenders).as("champs primitifs ajoutés après coup").isEmpty();
    }
}
